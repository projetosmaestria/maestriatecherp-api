const fs = require('fs');
const path = require('path');
const bancoEmpresa = require('../../utils/banco_empresa');

module.exports.uploadFotosOs = async function (req, res) {
    try {
        const fileName = req.params.name; // Nome do arquivo recebido
        const filePath = path.join(bancoEmpresa.config('PASTA_SAX'), "ImagensProdutos", path.basename(fileName)); // Caminho seguro
        const fileExt = path.extname(fileName).toLowerCase().replace(".", ""); // Extrai a extensão do arquivo

        if (!['jpeg', 'jpg', 'png'].includes(fileExt)) {
            return res.status(400).send('Tipo inválido');
        }

        if (!fs.existsSync(filePath)) {
            return res.status(404).send('Imagem não encontrada');
        }

        const fileBuffer = fs.readFileSync(filePath);
        const contentType = fileExt === 'png' ? 'image/png' : 'image/jpeg';

        res.writeHead(200, { 'Content-Type': contentType });
        res.end(fileBuffer, 'binary');

    } catch (error) {
        console.error("Erro ao carregar imagem:", error);
        res.status(500).send("Erro interno no servidor.");
    }
};

module.exports.downloadFotoOs = async function(req, res) {
    if(['xml','pdf'].includes(req.params.tipo.toLowerCase())){
        /*
        const param = await Parametros.findOne()
        url = Buffer.from(param.dataValues.fotos, 'base64').toString('ascii') + req.params.url
        url = url.replace('//','/')

        let strct = url.split('/')
        strct[1] = 'mnt'
        url = strct.join('/')
        */

        url = bancoEmpresa.config('PASTA_SAX') + "/NF-e Emitidas/" + req.params.nota + "-nfe." + req.params.tipo

        if(fs.existsSync(url)){
            fileToLoad = fs.readFileSync(url)

            if(req.params.tipo.toLowerCase() == 'xml'){
                res.writeHead(200, {'Content-Type':  'text/xml' });
            }else{
                res.writeHead(200, {'Content-Type':  'application/pdf' });
            }
            
            res.end(fileToLoad, 'binary');
        }else{
            res.status(404).send('Image not found')
        }
    }else{
        res.status(401).send('Tipo inválido')
    }
}