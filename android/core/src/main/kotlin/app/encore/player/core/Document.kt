package app.encore.player.core

// The privacy policy and the terms are the project's own PRIVACY.md and TERMS.md, so there's one text of each. They use
// headings, lists, **bold**, `code` and [links](…), and nothing else (the desktop's `Policy.tsx` reads them the same way).

/** a run of words that look the same; [link] is where they lead */
data class Words(val text: String, val strong: Boolean = false, val code: Boolean = false, val link: String? = null)

sealed interface Block {
    data class Heading(val text: String) : Block
    data class Paragraph(val words: List<Words>) : Block
    data class Points(val items: List<List<Words>>) : Block
    /** a small line of its own, such as the date */
    data class Note(val text: String) : Block
}

private val PIECES = Regex("""\*\*([^*]+)\*\*|`([^`]+)`|\[([^\]]+)]\(([^)]+)\)""")

fun readWords(text: String): List<Words> = buildList {
    var from = 0
    for (match in PIECES.findAll(text)) {
        if (match.range.first > from) add(Words(text.substring(from, match.range.first)))
        val (strong, code, words, link) = match.destructured
        add(if (strong.isNotEmpty()) Words(strong, strong = true) else if (code.isNotEmpty()) Words(code, code = true) else Words(words, link = link))
        from = match.range.last + 1
    }
    if (from < text.length) add(Words(text.substring(from)))
}

/** the document without its own title, which the page's heading says already */
fun readDocument(text: String): List<Block> = text.replace("\r\n", "\n").trim().split(Regex("\n{2,}")).mapNotNull { block ->
    when {
        block.startsWith("# ") -> null
        block.startsWith("## ") -> Block.Heading(block.drop(3))
        block.startsWith("- ") -> Block.Points(block.lines().map { readWords(it.removePrefix("- ")) })
        block.length > 2 && block.startsWith("*") && !block.startsWith("**") && block.endsWith("*") -> Block.Note(block.substring(1, block.length - 1))
        else -> Block.Paragraph(readWords(block))
    }
}
