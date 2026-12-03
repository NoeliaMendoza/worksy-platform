package com.plataformaempleo.api.candidate.domain.port.out;

/** Revisión orientativa; no guarda ni devuelve el texto del documento. */
public interface CvInspector {
    enum Result { CV_INDICATORS, FEW_INDICATORS, NO_TEXT }
    Result inspect(byte[] pdf);
}
