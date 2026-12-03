package com.plataformaempleo.api.candidate.infrastructure;

import com.plataformaempleo.api.candidate.application.ConsentService;
import com.plataformaempleo.api.candidate.application.CvService;
import com.plataformaempleo.api.candidate.application.CvInspectionService;
import com.plataformaempleo.api.candidate.domain.port.out.CvInspector;
import com.plataformaempleo.api.candidate.domain.port.out.CandidateProfileRepository;
import com.plataformaempleo.api.candidate.domain.port.out.CvDocumentRepository;
import com.plataformaempleo.api.candidate.domain.port.out.CvStorage;
import com.plataformaempleo.api.candidate.domain.port.out.CvUsage;
import java.time.Clock;
import org.springframework.context.annotation.Bean;
import org.springframework.context.annotation.Configuration;

/** Conecta los casos de uso del candidato con sus adaptadores. */
@Configuration
class CandidateConfig {

    @Bean
    CvInspectionService cvInspectionService(CvInspector inspector) { return new CvInspectionService(inspector); }

    @Bean
    CvService cvService(CvDocumentRepository documents, CvStorage storage, CvUsage usage, Clock clock) {
        return new CvService(documents, storage, usage, clock);
    }

    @Bean
    ConsentService consentService(CandidateProfileRepository profiles, Clock clock) {
        return new ConsentService(profiles, clock);
    }
}
