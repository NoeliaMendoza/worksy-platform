-- El nombre descriptivo es independiente del nombre original del archivo.
ALTER TABLE cv_documents ADD COLUMN display_name VARCHAR(120);
