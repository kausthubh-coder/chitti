package dev.kausthubh.chitti.notifications

import java.nio.ByteBuffer
import java.security.MessageDigest
import java.util.Locale

internal fun pairingNumber(code: String, publicKey: ByteArray): String {
  val normalized = code.uppercase(Locale.ROOT).replace(Regex("[\\s-]"), "")
  val digest = MessageDigest.getInstance("SHA-256")
  val codeHash = digest.digest(normalized.toByteArray(Charsets.UTF_8))
  digest.update(codeHash)
  val value = ByteBuffer.wrap(digest.digest(publicKey)).int.toLong() and 0xffffffffL
  return (value % 1_000_000).toString().padStart(6, '0')
}
