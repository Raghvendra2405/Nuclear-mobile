package com.anonymous.nuclearmobile

import com.facebook.react.bridge.Arguments
import com.facebook.react.bridge.Promise
import com.facebook.react.bridge.ReactApplicationContext
import com.facebook.react.bridge.ReactContextBaseJavaModule
import com.facebook.react.bridge.ReactMethod
import com.facebook.react.bridge.WritableMap
import com.facebook.react.module.annotations.ReactModule
import java.io.IOException
import java.util.concurrent.Executors
import java.util.concurrent.RejectedExecutionException
import org.schabi.newpipe.extractor.NewPipe
import org.schabi.newpipe.extractor.ServiceList
import org.schabi.newpipe.extractor.exceptions.ContentNotAvailableException
import org.schabi.newpipe.extractor.localization.ContentCountry
import org.schabi.newpipe.extractor.localization.Localization
import org.schabi.newpipe.extractor.services.youtube.linkHandler.YoutubeSearchQueryHandlerFactory
import org.schabi.newpipe.extractor.stream.AudioStream
import org.schabi.newpipe.extractor.stream.Stream
import org.schabi.newpipe.extractor.stream.StreamInfoItem

@ReactModule(name = YtExtractorModule.NAME)
class YtExtractorModule(context: ReactApplicationContext) : ReactContextBaseJavaModule(context) {
  // Bounded pool, not single-thread: the JS side now resolves a few queue
  // recommendations concurrently to cut radio-refill latency, which only
  // helps if these actually run in parallel instead of queuing behind one
  // thread. Each call builds its own NewPipeExtractor extractor instance with
  // no shared mutable state, and Rhino's Context is thread-local internally,
  // so concurrent use across a small pool is safe.
  private val worker = Executors.newFixedThreadPool(3)

  override fun getName(): String = NAME

  @ReactMethod
  fun search(query: String, promise: Promise) {
    runInBackground(promise, "E_YT_SEARCH", "YouTube search failed") {
      val searchQuery = query.trim()
      require(searchQuery.isNotEmpty()) { "Enter a search query." }

      val extractor = youtube.getSearchExtractor(
        searchQuery,
        listOf(YoutubeSearchQueryHandlerFactory.VIDEOS),
        ""
      )
      extractor.fetchPage()
      val page = extractor.initialPage
      val results = Arguments.createArray()
      page.items.asSequence().filterIsInstance<StreamInfoItem>().take(SEARCH_LIMIT).forEach { item ->
        results.pushMap(Arguments.createMap().apply {
          putString("id", youtube.streamLHFactory.getId(item.url))
          putString("title", item.name)
          putString("channel", item.uploaderName.orEmpty())
          putDouble("durationSec", item.duration.coerceAtLeast(0L).toDouble())
        })
      }
      if (results.size() == 0) {
        page.errors.firstOrNull()?.let { error ->
          throw IllegalStateException(error.message ?: "Could not read the search results.", error)
        }
      }
      results
    }
  }

  @ReactMethod
  fun extract(videoId: String, promise: Promise) {
    runInBackground(promise, "E_YT_EXTRACT", "YouTube audio extraction failed") {
      val id = videoId.trim()
      require(VIDEO_ID.matches(id)) { "Enter a valid 11-character YouTube video ID." }

      val extractor = youtube.getStreamExtractor(youtube.streamLHFactory.fromId(id))
      extractor.fetchPage()
      val audio = extractor.audioStreams.asSequence()
        .filter { it.hasStreamUrl() }
        .maxWithOrNull(compareBy<AudioStream> { it.codecPreference() }.thenBy { it.bitrateKbps() })

      if (audio != null) {
        audio.toResult(audio.codec, audio.bitrateKbps()) { extractor.length }
      } else {
        val video = extractor.videoStreams.asSequence()
          .filter { !it.isVideoOnly && it.hasStreamUrl() }
          .maxByOrNull { it.bitrate }
          ?: error("No stream with an audio track is available for this video.")
        val audioCodec = video.codec.orEmpty().substringAfterLast(',', "").trim()
        video.toResult(audioCodec, video.bitrate.coerceAtLeast(0) / 1_000.0) { extractor.length }
      }
    }
  }

  override fun invalidate() {
    worker.shutdown()
    super.invalidate()
  }

  private fun runInBackground(
    promise: Promise,
    fallbackCode: String,
    failure: String,
    operation: () -> Any
  ) {
    try {
      worker.execute {
        try {
          promise.resolve(operation())
        } catch (exception: Exception) {
          val visited = mutableSetOf<Throwable>()
          val cause = generateSequence<Throwable>(exception) { it.cause }
            .takeWhile(visited::add)
            .firstOrNull { it is ContentNotAvailableException || it is IOException }
          val detail = exception.message ?: cause?.message
          when (cause) {
            is ContentNotAvailableException ->
              promise.reject("E_YT_UNAVAILABLE", "$failure. ${detail ?: cause.javaClass.simpleName}")
            is IOException ->
              promise.reject("E_YT_NETWORK", "$failure. Network error. ${detail ?: "The network request failed."}")
            else ->
              promise.reject(fallbackCode, "$failure. ${detail ?: exception.javaClass.simpleName}")
          }
        }
      }
    } catch (exception: RejectedExecutionException) {
      promise.reject(fallbackCode, "$failure. The module is closing.")
    }
  }

  private fun Stream.hasStreamUrl(): Boolean = isUrl && content.isNotBlank()

  private fun AudioStream.codecPreference(): Int {
    val audioCodec = codec.orEmpty()
    return when {
      audioCodec.contains("mp4a", ignoreCase = true) -> 2
      audioCodec.contains("opus", ignoreCase = true) -> 1
      audioCodec.isBlank() && format?.suffix == "m4a" -> 2
      audioCodec.isBlank() && format?.suffix == "webm" -> 1
      else -> 0
    }
  }

  private fun AudioStream.bitrateKbps(): Double =
    if (bitrate > 0) bitrate / 1_000.0 else averageBitrate.coerceAtLeast(0).toDouble()

  private fun Stream.toResult(
    codec: String?,
    bitrateKbps: Double,
    lengthSec: () -> Long
  ): WritableMap {
    val durationMs = itagItem?.approxDurationMs?.takeIf { it > 0 }?.toDouble()
      ?: lengthSec().coerceAtLeast(0L) * 1_000.0
    return Arguments.createMap().apply {
      putString("url", content)
      putString("codec", codec?.takeIf { it.isNotBlank() } ?: "unknown")
      putString("container", format?.suffix ?: "unknown")
      putDouble("bitrateKbps", bitrateKbps)
      putDouble("durationMs", durationMs)
    }
  }

  companion object {
    const val NAME = "YtExtractor"
    private const val SEARCH_LIMIT = 6
    private val VIDEO_ID = Regex("[A-Za-z0-9_-]{11}")
    private val youtube by lazy {
      NewPipe.init(NewPipeDownloader(), Localization("en", "IN"), ContentCountry("IN"))
      ServiceList.YouTube
    }
  }
}
