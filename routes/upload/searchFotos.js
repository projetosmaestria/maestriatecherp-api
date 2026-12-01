const express = require("express");
const fs = require("fs");
const path = require("path");
const bancoEmpresa = require('../../utils/banco_empresa');
require("dotenv").config();

const router = express.Router();
const verificarjwt = require("../../middlewares/verificarjwt");

// Só nomes gerados pelo /uploadsFotos (img_<data>.jpg|png): impede ler arquivos fora da pasta das imagens
const NOME_VALIDO = /^[A-Za-z0-9_.-]+\.(jpe?g|png)$/i;

// Pastas do SAX da empresa da requisição (cada empresa tem a sua, ver bancoEmpresa.config)
function pastasDaEmpresa() {
    const pastas = [bancoEmpresa.config('PASTA_SAX') || "C:\\SistemaXkey"];
    const pastaSaxLinux = bancoEmpresa.config('PASTA_SAX_LINUX');
    if (pastaSaxLinux) pastas.push(pastaSaxLinux);
    return pastas;
}

// Endpoint para obter imagens em Base64
router.get("/", verificarjwt, async (req, res) => {
    try {
        let fileNames = req.query.files;

        if (!fileNames) {
            return res.status(400).json({ status: "error", message: "Nenhum arquivo especificado." });
        }

        // Se fileNames for uma string JSON, converter para array
        try {
            fileNames = JSON.parse(fileNames);
        } catch (err) {
            fileNames = Array.isArray(fileNames) ? fileNames : [fileNames];
        }

        let files = [];

        for (const fileName of fileNames) {
            if (typeof fileName !== "string" || !NOME_VALIDO.test(fileName) || fileName !== path.basename(fileName)) {
                files.push({ status: "error", file_name: String(fileName), message: "Nome de arquivo inválido." });
                continue;
            }
            let foundFile = null;

            for (const dir of pastasDaEmpresa()) {
                // Só o nome do arquivo: um "../" não sai da pasta de imagens da empresa
                const filePath = path.join(dir, "ImagensProdutos", path.basename(String(fileName)));
                if (fs.existsSync(filePath)) {
                    foundFile = filePath;
                    break;
                }
            }

            if (!foundFile) {
                files.push({ status: "error", file_name: fileName, message: "Arquivo não encontrado." });
                continue;
            }

            const fileBuffer = fs.readFileSync(foundFile);
            const base64Image = fileBuffer.toString("base64");
            const mimeType = fileName.endsWith(".png") ? "image/png" : "image/jpeg";

            files.push({
                status: "success",
                file_name: fileName,
                mime_type: mimeType,
                image: `data:${mimeType};base64,${base64Image}`
            });
        }

        res.json(files);
    } catch (error) {
        console.error("Erro ao obter imagens:", error);
        res.status(500).json({ status: "error", message: "Erro ao obter as imagens." });
    }
});

module.exports = router;
