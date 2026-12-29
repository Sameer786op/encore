package app.encore.player.core

// Who makes Vyse Music and how to reach them, as the About, Contact and Feedback pages say it: the desktop's
// `shared/about.ts` and `shared/feedback.ts`. Feedback goes by email, written in the app and sent by the person
// themselves: Vyse Music has no server to send it to.

const val MAKER = "Sameer"
const val CONTACT_EMAIL = "sameerrao786op@gmail.com"
const val WEBSITE = "https://sameer786op.github.io/encore/"
const val SOURCE_CODE = "https://github.com/Sameer786op/encore"
const val ISSUES = "$SOURCE_CODE/issues"
const val RELEASES = "$SOURCE_CODE/releases"

enum class FeedbackKind(val label: String, val ask: String, val hint: String, val subject: String) {
    Problem("Problem", "What happened?", "What you did, what you expected, and what happened instead.", "Vyse Music: something's wrong"),
    Idea("Idea", "What would make Vyse Music better?", "What you’d like to do, and what’s in the way today.", "Vyse Music: an idea"),
    Other("Other", "What’s on your mind?", "Anything you’d like to say.", "Vyse Music: feedback"),
}

const val LONGEST_MESSAGE = 6000

/** what they wrote, with which copy it's about */
fun feedbackBody(text: String, version: String, system: String): String = "${text.trim()}\n\n--\nVyse Music $version, $system"

/** "Android 17, OnePlus CPH2447"; a model that starts with its maker's name says it once */
fun androidSystem(release: String, maker: String, model: String): String {
    val phone = if (model.startsWith(maker, ignoreCase = true)) model else "$maker $model"
    return "Android $release, ${phone.trim().replaceFirstChar { it.uppercase() }}"
}
