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

  private fun read(context: Context, server: String): JSONObject? {
    val stored = storage(context).getString(alias(server), null) ?: return null
    return try {
      val (iv, data) = stored.split(".", limit = 2)
      val key = keys().getKey(STORAGE_KEY, null) as? SecretKey ?: return null
      val cipher = Cipher.getInstance("AES/GCM/NoPadding")
      cipher.init(Cipher.DECRYPT_MODE, key, GCMParameterSpec(128, decode(iv)))
      cipher.updateAAD(server.toByteArray())
      JSONObject(String(cipher.doFinal(decode(data)), Charsets.UTF_8))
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

  fun deviceId(context: Context, server: String): String? = read(context, server)?.getString("deviceId")

  private fun removedFlag(server: String) = "removed-" + alias(server)

  fun removed(context: Context, server: String) = storage(context).getBoolean(removedFlag(server), false)

  fun enrol(context: Context, server: String, code: String, name: String): String = synchronized(lock) {
    if (deviceId(context, server) != null && keys().containsAlias(alias(server))) return@synchronized "connected"
    val publicKey = try {
      keys().deleteEntry(alias(server))
      createKey(server)
      publicKeySpki(server)
    } catch (_: Exception) {
      return@synchronized "no-key"
    }
    val body = JSONObject().put("code", code).put("name", name).put("publicKey", publicKey)
    val (status, result) = authPost(server, "/enrol", body)
    if (status == 429) return@synchronized "limited"
    if (status == 400 || (status == 401 && result.optString("error") == "code_invalid")) return@synchronized "invalid"
    if (status !in 200..299) throw IOException("Couldn't connect the device (HTTP $status)")
    write(context, server, JSONObject().put("deviceId", result.getString("deviceId")))
    storage(context).edit().remove(removedFlag(server)).commit()
    "connected"
  }

  fun session(context: Context, enrollmentServer: String, rejected: String?, server: String): String? = synchronized(lock) {
    val stored = read(context, enrollmentServer) ?: return@synchronized null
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
    val (status, reply) = authPost(server, path, body, if (server != enrollmentServer) "renew" else null)
    if (status in 200..299) return reply
    if (status == 401 && reply.optString("error") == "device_removed") {
      if (!storage(context).edit().remove(alias(enrollmentServer)).putBoolean(removedFlag(enrollmentServer), true).commit())
        throw IOException("Couldn't remove device")
      onRemoved?.invoke(enrollmentServer)
      return null
    }
    throw IOException("Couldn't renew the device session (HTTP $status)")
  }

  private fun authPost(server: String, path: String, body: JSONObject, marker: String? = null): Pair<Int, JSONObject> {
    val origin = URI(server)
    require(origin.scheme == "https" && origin.host != null && origin.rawAuthority == origin.host +
      (if (origin.port == -1) "" else ":${origin.port}") && origin.rawPath.isEmpty() && origin.rawQuery == null &&
      origin.rawFragment == null)
    val connection = request("$server/api/devices/native$path", "POST", body.toString().toByteArray(), 10_000, 10_000,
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
    val token = session(context, deviceServer, null, target) ?: throw IOException("Connect to Chitti again")
    val connection = request(url, method, bytes, connectTimeout, readTimeout, fields, token)
    if (connection.responseCode != 401) return connection
    connection.disconnect()
    val fresh = session(context, deviceServer, token, target) ?: throw IOException("Connect to Chitti again")
    return request(url, method, bytes, connectTimeout, readTimeout, fields, fresh)
  }

  private fun request(
    url: String, method: String, body: ByteArray?, connectMs: Int, readMs: Int, headers: Map<String, String>, token: String?,
  ): HttpURLConnection {
    val connection = (URL(url).openConnection() as HttpURLConnection).apply {
      requestMethod = method
      connectTimeout = connectMs
      readTimeout = readMs
      instanceFollowRedirects = false
      for ((key, value) in headers) setRequestProperty(key, value)
      if (token != null) setRequestProperty(HEADER, token)
    }
    try {
      if (body != null) {
        connection.doOutput = true
        connection.outputStream.use { it.write(body) }
      }
      connection.responseCode
      return connection
    } catch (error: Exception) {
      connection.disconnect()
      throw error
    }
  }
}
