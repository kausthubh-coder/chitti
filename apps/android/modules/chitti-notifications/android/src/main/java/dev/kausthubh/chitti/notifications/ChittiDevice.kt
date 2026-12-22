package dev.kausthubh.chitti.notifications

import android.content.Context
import android.os.Build
import android.security.keystore.KeyGenParameterSpec
import android.security.keystore.KeyProperties
import android.security.keystore.StrongBoxUnavailableException
import android.util.Base64
import org.json.JSONObject
import java.io.IOException
import java.net.HttpURLConnection
import java.net.URI
import java.net.URL
import java.security.KeyPairGenerator
import java.security.KeyStore
import java.security.MessageDigest
import java.security.PrivateKey
import java.security.Signature
import java.security.spec.ECGenParameterSpec
import javax.crypto.Cipher
import javax.crypto.KeyGenerator
import javax.crypto.SecretKey
import javax.crypto.spec.GCMParameterSpec

object ChittiDevice {
  const val HEADER = "x-chitti-device"
  private const val MAC_HEADER = "x-chitti-mac"
  private const val FIRST_ROUTE_MS = 2_000
  private const val KEYSTORE = "AndroidKeyStore"
  private const val STORAGE_KEY = "chitti-device-storage"
  private val lock = Any()
  @Volatile var onRemoved: ((String) -> Unit)? = null

  private fun keys() = KeyStore.getInstance(KEYSTORE).apply { load(null) }
  private fun encode(bytes: ByteArray) = Base64.encodeToString(bytes, Base64.NO_WRAP)
  private fun decode(value: String) = Base64.decode(value, Base64.DEFAULT)

  private fun alias(server: String) = "chitti-device-" +
    MessageDigest.getInstance("SHA-256").digest(server.toByteArray()).joinToString("") { "%02x".format(it) }

  private fun createKey(server: String) = synchronized(lock) {
    val name = alias(server)
    if (!keys().containsAlias(name)) {
      fun generate(strongBox: Boolean) {
        val spec = KeyGenParameterSpec.Builder(name, KeyProperties.PURPOSE_SIGN)
          .setAlgorithmParameterSpec(ECGenParameterSpec("secp256r1"))
          .setDigests(KeyProperties.DIGEST_SHA256)
          .setUserAuthenticationRequired(false)
        if (Build.VERSION.SDK_INT >= 28) spec.setIsStrongBoxBacked(strongBox)
        KeyPairGenerator.getInstance(KeyProperties.KEY_ALGORITHM_EC, KEYSTORE).apply {
          initialize(spec.build())
          generateKeyPair()
        }
      }
      try {
        generate(Build.VERSION.SDK_INT >= 28)
      } catch (_: StrongBoxUnavailableException) {
        generate(false)
      }
    }
  }

  private fun publicKeySpki(server: String): String = encode(keys().getCertificate(alias(server)).publicKey.encoded)

  private fun sign(server: String, challenge: String): String {
    val bytes = decode(challenge)
    require(bytes.size == 32)
    val signature = Signature.getInstance("SHA256withECDSA")
    signature.initSign(keys().getKey(alias(server), null) as PrivateKey)
    signature.update(bytes)
    return encode(signature.sign())
  }

  private fun storageKey(): SecretKey {
    val stored = keys().getKey(STORAGE_KEY, null)
    if (stored is SecretKey) return stored
    return KeyGenerator.getInstance(KeyProperties.KEY_ALGORITHM_AES, KEYSTORE).apply {
      init(
        KeyGenParameterSpec.Builder(STORAGE_KEY, KeyProperties.PURPOSE_ENCRYPT or KeyProperties.PURPOSE_DECRYPT)
          .setBlockModes(KeyProperties.BLOCK_MODE_GCM)
          .setEncryptionPaddings(KeyProperties.ENCRYPTION_PADDING_NONE)
          .build()
      )
    }.generateKey()
  }

  private fun storage(context: Context) = context.getSharedPreferences("chitti-device-sessions", Context.MODE_PRIVATE)

  private class Unlocked(val server: String, val stored: String, val text: String)
  @Volatile private var unlocked: Unlocked? = null

  private fun read(context: Context, server: String): JSONObject? {
    val stored = storage(context).getString(alias(server), null) ?: return null
    unlocked?.let { if (it.server == server && it.stored == stored) return JSONObject(it.text) }
    return try {
      val (iv, data) = stored.split(".", limit = 2)
      val key = keys().getKey(STORAGE_KEY, null) as? SecretKey ?: return null
      val cipher = Cipher.getInstance("AES/GCM/NoPadding")
      cipher.init(Cipher.DECRYPT_MODE, key, GCMParameterSpec(128, decode(iv)))
      cipher.updateAAD(server.toByteArray())
      val text = String(cipher.doFinal(decode(data)), Charsets.UTF_8)
      JSONObject(text).also { unlocked = Unlocked(server, stored, text) }
    } catch (_: Exception) {
      null
    }
  }

  private fun write(context: Context, server: String, data: JSONObject) {
    val cipher = Cipher.getInstance("AES/GCM/NoPadding")
    cipher.init(Cipher.ENCRYPT_MODE, storageKey())
    cipher.updateAAD(server.toByteArray())
    val value = encode(cipher.iv) + "." + encode(cipher.doFinal(data.toString().toByteArray()))
    if (!storage(context).edit().putString(alias(server), value).commit()) throw IOException("Couldn't save device")
  }

  fun deviceId(context: Context, server: String): String? =
    read(context, server)?.takeUnless { it.optString("status") == "pending" }?.getString("deviceId")

  fun pairing(context: Context, server: String): String? =
    read(context, server)?.takeIf { it.optString("status") == "pending" }?.toString()

  private fun removedFlag(server: String) = "removed-" + alias(server)

  fun removed(context: Context, server: String) = storage(context).getBoolean(removedFlag(server), false)

  fun enrol(context: Context, server: String, code: String, name: String): String = synchronized(lock) {
    if (deviceId(context, server) != null && keys().containsAlias(alias(server))) return@synchronized "connected"
    if (pairing(context, server) != null) return@synchronized "pending"
    val publicKey = try {
      keys().deleteEntry(alias(server))
      createKey(server)
      publicKeySpki(server)
    } catch (_: Exception) {
      return@synchronized "no-key"
    }
    val body = JSONObject().put("code", code).put("name", name).put("publicKey", publicKey)
    val (status, result) = authRequest(server, "/enrol", body)
    if (status == 429) return@synchronized "limited"
    if (status == 400 || (status == 401 && result.optString("error") == "code_invalid")) return@synchronized "invalid"
    if (status !in 200..299) throw IOException("Couldn't connect the device (HTTP $status)")
    if (result.optString("status") == "pending") {
      val match = pairingNumber(code, decode(publicKey))
      write(context, server, result.put("match", match))
      return@synchronized "pending"
    }
    write(context, server, JSONObject().put("deviceId", result.getString("deviceId")))
    storage(context).edit().remove(removedFlag(server)).commit()
    "connected"
  }

  fun pollPairing(context: Context, server: String): String = synchronized(lock) {
    val stored = read(context, server) ?: return@synchronized "expired"
    if (stored.optString("status") != "pending") return@synchronized "connected"
    val id = stored.getString("requestId")
    require(id.matches(Regex("[a-f0-9-]{36}")))
    val (status, result) = authRequest(server, "/pending/$id", null)
    if (status == 429) return@synchronized "pending"
    if (status !in 200..299) throw IOException("Couldn't check device approval (HTTP $status)")
    when (result.getString("status")) {
      "approved" -> {
        write(context, server, JSONObject().put("deviceId", stored.getString("deviceId")))
        storage(context).edit().remove(removedFlag(server)).commit()
        "connected"
      }
      "denied", "expired" -> {
        storage(context).edit().remove(alias(server)).commit()
        result.getString("status")
      }
      "pending" -> "pending"
      else -> throw IOException("Couldn't read device approval")
    }
  }

  fun cancelPairing(context: Context, server: String) = synchronized(lock) {
    val stored = read(context, server)?.takeIf { it.optString("status") == "pending" } ?: return@synchronized
    val id = stored.getString("requestId")
    require(id.matches(Regex("[a-f0-9-]{36}")))
    runCatching { authRequest(server, "/pending/$id", null, method = "DELETE") }
    storage(context).edit().remove(alias(server)).commit()
  }

  fun session(context: Context, enrollmentServer: String, rejected: String?, server: String): String? = synchronized(lock) {
    val stored = read(context, enrollmentServer) ?: return@synchronized null
    if (stored.optString("status") == "pending") return@synchronized null
    val token = stored.optString("token")
    if (token.isNotEmpty() && token != rejected && stored.optLong("expiresAt") > System.currentTimeMillis() + 15_000)
      return@synchronized token
    val body = JSONObject().put("deviceId", stored.getString("deviceId"))
    val challenge = renew(context, enrollmentServer, server, "/challenge", body) ?: return@synchronized null
    val value = challenge.getString("challenge")
    body.put("challenge", value).put("signature", sign(enrollmentServer, value))
    val session = renew(context, enrollmentServer, server, "/session", body) ?: return@synchronized null
    val fresh = session.getString("token")
    write(context, enrollmentServer, stored.put("token", fresh).put("expiresAt", session.getLong("expiresAt")))
    fresh
  }

  private fun renew(context: Context, enrollmentServer: String, server: String, path: String, body: JSONObject): JSONObject? {
    val (status, reply) = authRequest(server, path, body, if (server != enrollmentServer) "renew" else null)
    if (status in 200..299) return reply
    if (status == 401 && reply.optString("error") == "device_removed") {
      if (!storage(context).edit().remove(alias(enrollmentServer)).putBoolean(removedFlag(enrollmentServer), true).commit())
        throw IOException("Couldn't remove device")
      onRemoved?.invoke(enrollmentServer)
      return null
    }
    throw IOException("Couldn't renew the device session (HTTP $status)")
  }

  private fun authRequest(
    server: String, path: String, body: JSONObject?, marker: String? = null, method: String = if (body == null) "GET" else "POST",
  ): Pair<Int, JSONObject> {
    val origin = URI(server)
    require(origin.scheme == "https" && origin.host != null && origin.rawAuthority == origin.host +
      (if (origin.port == -1) "" else ":${origin.port}") && origin.rawPath.isEmpty() && origin.rawQuery == null &&
      origin.rawFragment == null)
    val connection = request("$server/api/devices/native$path", method, body?.toString()?.toByteArray(), 4_000, 10_000,
      mapOf("content-type" to "application/json"), marker)
    return try {
      val status = connection.responseCode
      val input = if (status in 200..299) connection.inputStream else connection.errorStream
      val text = input?.bufferedReader()?.use { it.readText() }
      status to (if (status in 200..299) JSONObject(text ?: "{}") else runCatching { JSONObject(text ?: "{}") }.getOrDefault(JSONObject()))
    } finally {
      connection.disconnect()
    }
  }

  fun connect(
    context: Context,
    path: String,
    method: String = "GET",
    body: JSONObject? = null,
    readTimeout: Int = 10_000,
    repeatable: Boolean = false,
  ): HttpURLConnection = firstReached(ChittiNotifications.servers(context), repeatable) { server, last ->
    connectTo(context, "$server$path", method, body, connectTimeout = if (last) 10_000 else FIRST_ROUTE_MS,
      readTimeout = readTimeout, server = server).also { ChittiNotifications.answeredOn(context, server) }
  }

  fun connectTo(
    context: Context,
    url: String,
    method: String = "GET",
    body: JSONObject? = null,
    headers: Map<String, String> = emptyMap(),
    connectTimeout: Int = 10_000,
    readTimeout: Int = 10_000,
    deviceServer: String? = ChittiNotifications.deviceServer(context),
    server: String? = ChittiNotifications.server(context),
  ): HttpURLConnection {
    val target = server?.takeIf { deviceServer != null && url.startsWith("$it/") }
    val bytes = body?.toString()?.toByteArray()
    val fields = if (body == null) headers else headers + ("content-type" to "application/json")
    if (target == null || deviceServer == null) return request(url, method, bytes, connectTimeout, readTimeout, fields, null)
    fun signIn(rejected: String?) = try {
      session(context, deviceServer, rejected, target)
    } catch (error: IOException) {
      throw NotReached(error)
    } ?: throw IOException("Connect to Chitti again")
    val token = signIn(null)
    val connection = request(url, method, bytes, connectTimeout, readTimeout, fields, token)
    if (connection.responseCode != 401) return connection
    connection.disconnect()
    return request(url, method, bytes, connectTimeout, readTimeout, fields, signIn(token))
  }

  private fun request(
    url: String, method: String, body: ByteArray?, connectMs: Int, readMs: Int, headers: Map<String, String>, token: String?,
  ): HttpURLConnection {
    val connection = (URL(url).openConnection() as HttpURLConnection).apply {
      requestMethod = method
      connectTimeout = connectMs
      readTimeout = readMs
      instanceFollowRedirects = false
      doOutput = body != null
      for ((key, value) in headers) setRequestProperty(key, value)
      if (token != null) setRequestProperty(HEADER, token)
    }
    try {
      try {
        connection.connect()
      } catch (error: IOException) {
        throw NotReached(error)
      }
      if (body != null) connection.outputStream.use { it.write(body) }
      if (connection.responseCode == 503 && connection.getHeaderField(MAC_HEADER) == "unreachable") throw NotReached()
      return connection
    } catch (error: Exception) {
      connection.disconnect()
      throw error
    }
  }
}

internal class NotReached(cause: Throwable? = null) : IOException("Couldn't reach the Mac", cause)

internal fun <T> firstReached(servers: List<String>, repeatable: Boolean, ask: (String, Boolean) -> T): T {
  var failure: IOException = NotReached()
  for ((index, server) in servers.withIndex()) {
    try {
      return ask(server, index == servers.lastIndex)
    } catch (error: IOException) {
      if (error !is NotReached && !repeatable) throw error
      failure = error
    }
  }
  throw failure
}
