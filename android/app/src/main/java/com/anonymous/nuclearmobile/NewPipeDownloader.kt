package com.anonymous.nuclearmobile

import java.util.concurrent.TimeUnit
import okhttp3.OkHttpClient
import okhttp3.Request as HttpRequest
import okhttp3.RequestBody.Companion.toRequestBody
import org.schabi.newpipe.extractor.downloader.Downloader
import org.schabi.newpipe.extractor.downloader.Request
import org.schabi.newpipe.extractor.downloader.Response

internal class NewPipeDownloader : Downloader() {
  private val client = OkHttpClient.Builder()
    .callTimeout(20, TimeUnit.SECONDS)
    .build()

  override fun execute(request: Request): Response {
    val method = request.httpMethod()
    val data = request.dataToSend()
    val body = when {
      data != null -> data.toRequestBody()
      method == "POST" -> ByteArray(0).toRequestBody()
      else -> null
    }
    val httpRequest = HttpRequest.Builder()
      .url(request.url())
      .method(method, body)
      .apply {
        request.headers().forEach { (name, values) ->
          values.forEach { value -> addHeader(name, value) }
        }
      }
      .build()

    return client.newCall(httpRequest).execute().use { response ->
      Response(
        response.code,
        response.message,
        response.headers.toMultimap(),
        response.body?.string(),
        response.request.url.toString()
      )
    }
  }
}
