package app.afkstudio.android.bot

import org.json.JSONObject
import org.junit.Assert.assertEquals
import org.junit.Assert.assertFalse
import org.junit.Assert.assertNull
import org.junit.Assert.assertTrue
import org.junit.Test

/**
 * What the phone believes about a plan, and what it must refuse to believe.
 *
 * The server decides the allowance; these tests are about not inventing a
 * different one on the phone, and about the difference between "no limit" and
 * "no allowance" — which, rendered carelessly, tells a paying customer they have
 * run out.
 */
class AllowanceTest {

    @Test
    fun `a selling server reports the plan and the allowance`() {
        val cloud = Json.cloud(
            JSONObject(
                """
                {"selling":true,"plan":"pro",
                 "quota":{"unlimited":true,"cloudBotSlots":25,"cloudBotsUsed":2,
                          "minutesUsedToday":30,"minutesLimit":null},
                 "signedIn":true}
                """.trimIndent()
            )
        )
        assertEquals("pro", cloud.plan)
        assertTrue(cloud.isPro)
        assertTrue(cloud.selling)
        assertEquals(true, cloud.allowance?.unlimited)
        // No limit is null, never zero: zero would render as "used up".
        assertNull(cloud.allowance?.minutesLimit)
    }

    @Test
    fun `a free account on a selling server has a real limit`() {
        val cloud = Json.cloud(
            JSONObject(
                """
                {"selling":true,"plan":"free","signedIn":true,
                 "quota":{"unlimited":false,"cloudBotSlots":1,"cloudBotsUsed":1,
                          "minutesUsedToday":120,"minutesLimit":360}}
                """.trimIndent()
            )
        )
        assertFalse(cloud.isPro)
        assertEquals(1, cloud.allowance?.cloudBots)
        assertEquals(240, cloud.allowance?.minutesLeft)
    }

    @Test
    fun `minutes left never goes negative`() {
        val allowance = Allowance(unlimited = false, minutesToday = 400, minutesLimit = 360)
        assertEquals(0, allowance.minutesLeft)
    }

    @Test
    fun `an unanswered server is unknown, not free`() {
        // A phone that has not been told the plan yet must not claim one. Showing
        // "Free" to somebody who has paid is worse than a moment of not knowing.
        val cloud = Json.cloud(JSONObject("""{"signedIn":true,"selling":true}"""))
        assertNull(cloud.plan)
        assertFalse(cloud.isPro)
        assertNull(cloud.allowance)
    }

    @Test
    fun `a single-tier server has nothing for sale`() {
        // The plan field says "free", but everybody gets the unlimited allowance.
        // This is why the screen hides the plan entirely when selling is false.
        val cloud = Json.cloud(
            JSONObject(
                """
                {"selling":false,"plan":"free","signedIn":true,
                 "quota":{"unlimited":true,"cloudBotSlots":25,"cloudBotsUsed":0,
                          "minutesUsedToday":0,"minutesLimit":null}}
                """.trimIndent()
            )
        )
        assertFalse(cloud.selling)
        assertFalse(cloud.isPro)
        assertEquals(true, cloud.allowance?.unlimited)
    }

    @Test
    fun `a server a version behind still parses`() {
        // No plan, no quota, no selling flag: the fields simply are not there.
        val cloud = Json.cloud(JSONObject("""{"signedIn":true,"email":"a@b.test"}"""))
        assertTrue(cloud.signedIn)
        assertNull(cloud.plan)
        assertNull(cloud.allowance)
        assertFalse(cloud.selling)
    }

    @Test
    fun `a self-hosted session is not an official session`() {
        // Older engine builds only carried signedIn for the active server.
        // Visiting Mine must not make Official appear authenticated.
        val cloud = Json.cloud(
            JSONObject("""{"activeServer":"self","signedIn":true}""")
        )

        assertTrue(cloud.activeSignedIn)
        assertFalse(cloud.officialSignedIn)
    }

    @Test
    fun `explicit server sessions stay independent`() {
        val cloud = Json.cloud(
            JSONObject(
                """{"activeServer":"self","signedIn":true,
                   "officialSignedIn":false,"selfSignedIn":true}"""
            )
        )

        assertTrue(cloud.activeSignedIn)
        assertFalse(cloud.officialSignedIn)
        assertTrue(cloud.selfSignedIn)
    }

    @Test
    fun `missing quota keys do not crash the parse`() {
        val cloud = Json.cloud(JSONObject("""{"quota":{},"plan":"pro"}"""))
        assertEquals(0, cloud.allowance?.cloudBots)
        assertNull(cloud.allowance?.minutesLimit)
    }
}
