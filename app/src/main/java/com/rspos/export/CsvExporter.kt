package com.rspos.export

import com.rspos.reports.ReportResult
import java.io.File
import java.io.FileWriter

object CsvExporter {

    /** Writes a ReportResult<T> to a .csv file and returns the File. */
    fun <T> export(report: ReportResult<T>, outputDir: File, fileName: String? = null): File {
        val safeName = (fileName ?: report.title.replace(" ", "_")) + ".csv"
        val file = File(outputDir, safeName)
        FileWriter(file).use { writer ->
            writer.append(report.columns.joinToString(",") { escape(it) })
            writer.append("\n")
            for (row in report.rows) {
                val values = report.toRowValues(row)
                writer.append(values.joinToString(",") { escape(it) })
                writer.append("\n")
            }
        }
        return file
    }

    private fun escape(value: String): String {
        val needsQuoting = value.contains(",") || value.contains("\"") || value.contains("\n")
        val escaped = value.replace("\"", "\"\"")
        return if (needsQuoting) "\"$escaped\"" else escaped
    }
}
