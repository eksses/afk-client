package app.afkstudio.android.bot

import org.junit.Assert.assertEquals
import org.junit.Test

/**
 * The cases that used to be wrong in the add screen.
 *
 * Each one is something a person can paste from a server list or type from
 * memory, and each has exactly one sensible interpretation.
 */
class AddressTest {

    private fun split(raw: String) = Address.split(raw)

    @Test
    fun plainHostUsesTheDefaultPort() {
        assertEquals("play.example.net", split("play.example.net").host)
        assertEquals(25565, split("play.example.net").port)
    }

    @Test
    fun hostWithPortKeepsIt() {
        assertEquals("203.0.113.10", split("203.0.113.10:25566").host)
        assertEquals(25566, split("203.0.113.10:25566").port)
    }

    @Test
    fun schemeAndTrailingSlashAreDropped() {
        assertEquals("play.example.net", split("minecraft://play.example.net/").host)
        assertEquals(25565, split("minecraft://play.example.net/").port)
        assertEquals("example.net", split("mc://example.net").host)
        assertEquals("example.net", split("https://example.net").host)
    }

    @Test
    fun whitespaceIsIgnored() {
        assertEquals("play.example.net", split("  play.example.net  ").host)
    }

    @Test
    fun bracketedIpv6KeepsThePort() {
        val result = split("[2001:db8::1]:25570")
        assertEquals("2001:db8::1", result.host)
        assertEquals(25570, result.port)
    }

    @Test
    fun bracketedIpv6WithoutPort() {
        assertEquals(25565, split("[::1]").port)
        assertEquals("::1", split("[::1]").host)
    }

    @Test
    fun bareIpv6IsNotMistakenForAPort() {
        val result = split("2001:db8:85a3::8a2e:370:7334")
        assertEquals("2001:db8:85a3::8a2e:370:7334", result.host)
        assertEquals(25565, result.port)
    }

    @Test
    fun nonsensePortFallsBackToTheDefault() {
        assertEquals(25565, split("play.example.net:abc").port)
        assertEquals(25565, split("play.example.net:99999").port)
        assertEquals(25565, split("play.example.net:0").port)
    }

    @Test
    fun emptyStaysEmpty() {
        assertEquals("", split("").host)
        assertEquals(25565, split("").port)
    }

    @Test
    fun displayHidesTheDefaultPort() {
        assertEquals("play.example.net", Address.display("play.example.net", 25565))
        assertEquals("play.example.net:25566", Address.display("play.example.net", 25566))
    }
}
