package com.plataformaempleo.api.candidate.infrastructure.text;

import com.plataformaempleo.api.candidate.domain.port.out.CvInspector;
import com.plataformaempleo.common.domain.DomainException;
import java.io.IOException;
import java.text.Normalizer;
import java.util.Locale;
import java.util.regex.Pattern;
import org.apache.pdfbox.Loader;
import org.apache.pdfbox.pdmodel.PDDocument;
import org.apache.pdfbox.pdmodel.encryption.InvalidPasswordException;
import org.apache.pdfbox.text.PDFTextStripper;
import org.springframework.stereotype.Component;

/** Revisión limitada a las primeras páginas. El texto no se persiste ni se registra. */
@Component
public class PdfCvInspector implements CvInspector {
    private static final Pattern INDICATOR = Pattern.compile("\\b(experiencia|experience|educacion|education|formacion|estudios|skills|habilidades|competencias|proyectos|projects|curriculum|resume|perfil profesional)\\b");

    @Override public Result inspect(byte[] pdf) {
        try (PDDocument doc = Loader.loadPDF(pdf)) {
            if (doc.isEncrypted()) throw new DomainException("cv.file.encrypted", "El PDF está protegido. Desbloquéalo antes de subirlo");
            if (doc.getNumberOfPages() == 0) throw new DomainException("cv.file.unreadable", "El PDF no contiene páginas");
            PDFTextStripper stripper = new PDFTextStripper();
            stripper.setEndPage(Math.min(doc.getNumberOfPages(), 5));
            String text = stripper.getText(doc);
            if (text.isBlank()) return Result.NO_TEXT;
            String normalized = Normalizer.normalize(text, Normalizer.Form.NFD).replaceAll("\\p{M}+", "").toLowerCase(Locale.ROOT);
            return INDICATOR.matcher(normalized).find() ? Result.CV_INDICATORS : Result.FEW_INDICATORS;
        } catch (InvalidPasswordException e) {
            throw new DomainException("cv.file.encrypted", "El PDF está protegido. Desbloquéalo antes de subirlo");
        } catch (IOException | RuntimeException e) {
            if (e instanceof DomainException domain) throw domain;
            throw new DomainException("cv.file.unreadable", "El PDF está dañado o no se puede leer");
        }
    }
}
