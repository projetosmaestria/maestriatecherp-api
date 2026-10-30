const express = require("express");
const fs = require("fs");
const path = require("path");
require("dotenv").config();

const router = express.Router();
const verificarjwt = require("../../middlewares/verificarjwt");

const pastaSax = process.env.PASTA_SAX || "C:\\SistemaXkey";
const pastaSaxLinux = process.env.PASTA_SAX_LINUX;
const uploadDirs = [pastaSax];

if (pastaSaxLinux) {
    uploadDirs.push(pastaSaxLinux);
}

uploadDirs.forEach(dir => {
    const uploadPath = path.join(dir, "ImagensProdutos");
    if (!fs.existsSync(uploadPath)) {
        fs.mkdirSync(uploadPath, { recursive: true });
    }
});

router.post("/", verificarjwt, async (req, res) => {
    // console.log( req.body);
    try {
        const { image, mime_type } = req.body;

        if (!image || !mime_type) {
            return res.status(400).json({ status: "error", message: "Dados inválidos. Envie 'image' e 'mime_type'." });
        }

        let extension = "";
        if (mime_type === "image/jpeg") {
            extension = "jpg";
        } else if (mime_type === "image/png") {
            extension = "png";
        } else {
            return res.status(400).json({ status: "error", message: "Tipo de arquivo não suportado." });
        }

        const fileName = `img_${Date.now()}.${extension}`;
        const base64Data = image.replace(/^data:image\/\w+;base64,/, "");
        const buffer = Buffer.from(base64Data, "base64");
        const savedPaths = [];
        uploadDirs.forEach(dir => {
            const filePath = path.join(dir, "ImagensProdutos", fileName);
            fs.writeFileSync(filePath, buffer);
            savedPaths.push(filePath);
        });

        res.json({
            status: "success",
            message: "Imagem salva com sucesso.",
            file_name: fileName,
            file_paths: savedPaths
        });
    } catch (error) {
        // console.error("Erro ao salvar a imagem:", error);
        res.status(500).json({ status: "error", message: "Erro no servidor." });
    }
});

module.exports = router;
