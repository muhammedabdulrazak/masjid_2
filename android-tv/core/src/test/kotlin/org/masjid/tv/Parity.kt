package org.masjid.tv

import java.io.File
import java.time.LocalDate

fun main(){
    val output=File("build/prayer-reference.jsonl")
    output.parentFile.mkdirs()
    output.bufferedWriter().use { out ->
        val cfg=config()
        for (day in days(LocalDate.of(2027,1,1),LocalDate.of(2036,12,31))) {
            out.appendLine(obj("date" to day.toString(),"times" to Solar.calculate(day,cfg)).toString())
        }
    }
}
