const express = require('express');
const multer = require('multer');
const path = require('path');
const { exec } = require('child_process');
const fs = require('fs');
const crypto = require('crypto');
const mime = require('mime-types');
require("dotenv").config();

const router = express.Router();

// Configura onde as imagens serão salvas temporariamente
//const upload = multer({ dest: 'uploads/' });
var storage = multer.diskStorage({
    destination: function (req, file, cb) {
        cb(null, './uploads/')
    },
    filename: function (req, file, cb) {
        crypto.pseudoRandomBytes(16, function (err, raw) {
            cb(null, raw.toString('hex') + Date.now() + '.' + mime.extension(file.mimetype));
        });
    }
});
const upload = multer({ storage: storage });

router.post('/', upload.single('image'), (req, res) => {
    const imagePath = req.file.path;

    // Caminho para o JAR do ZXing
    const jarPath = path.join(__dirname, 'libs/*');
    
    //console.log(`java -cp "../../;../../libs/*" DecodeBarcode ${imagePath}`)
    //const cmd = `java -cp ${jarPath} com.google.zxing.client.j2se.CommandLineRunner ${imagePath}`;
    //const cmd = `java -cp "../../;../../libs/*" DecodeBarcode ${imagePath}`;
    // Separador do classpath: ";" no Windows, ":" no Linux
    const cmd = `java -cp ".${path.delimiter}libs/*" DecodeBarcode ${imagePath}`;

    exec(cmd, (error, stdout, stderr) => {
        fs.unlinkSync(imagePath); // remove imagem temporária

        if (error) {
            console.error(stderr);
            return res.status(200).json({ error: true, msg: 'Falha na leitura do código.' });
        }

        const match = stdout.match(/detectado:\s*(.+)/);
        
        if (match) {
            return res.json({ error: false, code: match[1] });
        } else {
            return res.status(200).json({ error: true, msg: 'Código não detectado.' });
        }
    });
});

module.exports = router;
