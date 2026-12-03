package com.plataformaempleo.api.candidate.application;

import com.plataformaempleo.api.candidate.domain.model.PdfFile;
import com.plataformaempleo.api.candidate.domain.port.out.CvInspector;
import com.plataformaempleo.api.identity.domain.model.Role;
import com.plataformaempleo.api.shared.application.Actor;

public class CvInspectionService {
    private final CvInspector inspector;
    public CvInspectionService(CvInspector inspector) { this.inspector = inspector; }
    public CvInspector.Result inspect(Actor actor, byte[] content) {
        actor.requireRole(Role.CANDIDATE);
        return inspector.inspect(PdfFile.of(content).content());
    }
}
