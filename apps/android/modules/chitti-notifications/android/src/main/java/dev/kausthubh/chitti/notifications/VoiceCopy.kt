package dev.kausthubh.chitti.notifications

import android.media.MediaCodec
import android.media.MediaCodecInfo
import android.media.MediaFormat
import android.media.MediaMuxer
import java.io.DataInputStream
import java.io.File
import java.nio.ByteBuffer

internal object VoiceCopy {
  private const val BITS_PER_SECOND = 64_000
  private const val WAIT_US = 10_000L

  fun write(wav: File): File {
    val copy = File(wav.parentFile, "${wav.nameWithoutExtension}.m4a")
    val part = File(wav.parentFile, "${wav.nameWithoutExtension}.part")
    val format = MediaFormat.createAudioFormat(MediaFormat.MIMETYPE_AUDIO_AAC, VoiceSound.RATE, 1).apply {
      setInteger(MediaFormat.KEY_AAC_PROFILE, MediaCodecInfo.CodecProfileLevel.AACObjectLC)
      setInteger(MediaFormat.KEY_BIT_RATE, BITS_PER_SECOND)
    }
    val encoder = MediaCodec.createEncoderByType(MediaFormat.MIMETYPE_AUDIO_AAC)
    try {
      encoder.configure(format, null, null, MediaCodec.CONFIGURE_FLAG_ENCODE)
      encoder.start()
      DataInputStream(wav.inputStream().buffered()).use { sound ->
        sound.skipBytes(VoiceSound.HEADER)
        encode(encoder, sound, (wav.length() - VoiceSound.HEADER) / VoiceSound.WAV_BYTES, part)
      }
      check(part.renameTo(copy)) { "The copy couldn't be saved." }
      return copy
    } finally {
      encoder.release()
      part.delete()
    }
  }

  private fun encode(encoder: MediaCodec, sound: DataInputStream, samples: Long, to: File) {
    val muxer = MediaMuxer(to.path, MediaMuxer.OutputFormat.MUXER_OUTPUT_MPEG_4)
    try {
      val info = MediaCodec.BufferInfo()
      var read = 0L
      var fed = false
      var track = -1
      while (true) {
        if (!fed) {
          val slot = encoder.dequeueInputBuffer(WAIT_US)
          if (slot >= 0) {
            val buffer = encoder.getInputBuffer(slot)!!
            val count = minOf(samples - read, (buffer.capacity() / 2).toLong()).toInt()
            fill(buffer, sound, count)
            fed = read + count == samples
            val flags = if (fed) MediaCodec.BUFFER_FLAG_END_OF_STREAM else 0
            encoder.queueInputBuffer(slot, 0, count * 2, read * 1_000_000 / VoiceSound.RATE, flags)
            read += count
          }
        }
        val slot = encoder.dequeueOutputBuffer(info, WAIT_US)
        if (slot == MediaCodec.INFO_OUTPUT_FORMAT_CHANGED) {
          track = muxer.addTrack(encoder.outputFormat)
          muxer.start()
        }
        if (slot < 0) continue
        if (info.size > 0 && info.flags and MediaCodec.BUFFER_FLAG_CODEC_CONFIG == 0)
          muxer.writeSampleData(track, encoder.getOutputBuffer(slot)!!, info)
        encoder.releaseOutputBuffer(slot, false)
        if (info.flags and MediaCodec.BUFFER_FLAG_END_OF_STREAM != 0) break
      }
      muxer.stop()
    } finally {
      muxer.release()
    }
  }

  private fun fill(buffer: ByteBuffer, sound: DataInputStream, count: Int) {
    val bytes = ByteArray(count * VoiceSound.WAV_BYTES)
    sound.readFully(bytes)
    buffer.clear()
    for (i in 0 until count) {
      buffer.put(bytes[i * VoiceSound.WAV_BYTES + 1])
      buffer.put(bytes[i * VoiceSound.WAV_BYTES + 2])
    }
  }
}
