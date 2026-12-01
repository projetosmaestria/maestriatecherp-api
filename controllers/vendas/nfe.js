const fs = require('fs'); 
const bancoEmpresa = require('../../utils/banco_empresa');

module.exports.download = async function(req, res) {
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