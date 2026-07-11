package com.rspos.opsreports.export

import com.rspos.opsreports.model.ReportTable
import java.io.File
import java.io.FileOutputStream

/** Export PDF/Excel/CSV — CSV writer. No external dependency required. */
object CsvExporter {

    fun toCsvString(table: ReportTable): String {
        val sb = StringBuilder()
        sb.append("# ${table.title}\n")
        if (table.subtitle.isNotBlank()) sb.append("# ${table.subtitle}\n")

        sb.append(table.columns.joinToString(",") { escape(it.label) }).append("\n")
        for (row in table.rows) {
            sb.append(table.columns.joinToString(",") { col -> escape(row[col.key] ?: "") }).append("\n")
        }
        table.totalsRow?.let { totals ->
            sb.append(table.columns.joinToString(",") { col -> escape(totals[col.key] ?: "") }).append("\n")
        }
        return sb.toString()
    }

    /** Writes to [outputDir]/[fileName].csv and returns the written File. */
    fun exportToFile(table: ReportTable, outputDir: File, fileName: String): File {
        if (!outputDir.exists()) outputDir.mkdirs()
        val file = File(outputDir, "$fileName.csv")
        FileOutputStream(file).use { it.write(toCsvString(table).toByteArray(Charsets.UTF_8)) }
        return file
    }

    private fun escape(value: String): String {
        val needsQuoting = value.contains(",") || value.contains("\"") || value.contains("\n")
        return if (needsQuoting) "\"${value.replace("\"", "\"\"")}\"" else value
    }
}
