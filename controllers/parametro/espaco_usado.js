const fs = require("fs")
const path = require("path")
const ParamCTe = require('../../models/parametro/param_cte');
const ParamNFe = require('../../models/parametro/param_nfe');
const ParamNFSe = require('../../models/parametro/param_nfse');
const Parametros = require('../../models/parametro/parametros');
const bancoEmpresa = require('../../utils/banco_empresa');

const getAllFiles = (dirPath, aof, recursive) => {
    
    arrayOfFiles = aof
    
    if(fs.existsSync(dirPath)){
        files = fs.readdirSync(dirPath)

        if(files.length > 0){
            files.forEach(function(file) {
                if (fs.statSync(dirPath + "/" + file).isDirectory()) {
                    if(recursive){
                        arrayOfFiles = getAllFiles(dirPath + "/" + file, aof, recursive)
                    }
                } else {
                    arrayOfFiles.push(path.join(__dirname, dirPath, file))
                }
            })
        }
    }
    
    return arrayOfFiles
}

async function GetSize(obj, default_folder, recursive = true){
    let totalSize = 0
    let folders = []
    
    if(obj.length == 0){
        for(let i = 0; i < obj.length; i++){
            if(obj[i].local_arq != ''){
                if(!folders.includes(obj[i].local_arq)){
                    folders.push(obj[i].local_arq)
                }
            }
        }
    }

    if(folders.length == 0){
        for(let i = 0; i < default_folder.length; i++){
            folders.push(bancoEmpresa.config('PASTA_SAX') + '/' + default_folder[i])
        }
    }

    for(let i = 0; i < folders.length; i++){
        const arrayOfFiles = getAllFiles(folders[i], [], recursive)
        if(arrayOfFiles.length > 0){
            for(let i = 0; i < arrayOfFiles.length; i++){
                const strct = arrayOfFiles[i].split('.')
                if(strct[strct.length-1].toLowerCase() == 'jpg'){
                    totalSize += fs.statSync(arrayOfFiles[i]).size
                }
            }
        }
    }

    return totalSize
}

module.exports.usado = async (req, res)=>{
    // CT-e: tabela param_cte
    const param_cte = await ParamCTe.findAll();
    const cte_default = [
        'CT-e Canceladas',
        'CT-e DPec',
        'CT-e Emitidas',
        'CT-e Eventos',
        'CT-e Inutilizadas',
    ]
    
    // MFD-e: cadastro apenas na pasta padrão, sem opção de parametrização
    const mfde_default = [
        'MFD-e Canceladas',
        'MFD-e DPec',
        'MFD-e Emitidas',
        'MFD-e Inutilizadas',
        'MFD-e PDF',
    ]

    // NF-e & NFC-e: tabela param_nfe
    const param_nfe = await ParamNFe.findAll();
    const nfe_default = [
        'NF-e Canceladas',
        'NF-e DPec',
        'NF-e Emitidas',
        'NF-e Eventos',
        'NF-e Inutilizadas',
        'NF-e PDF',
    ]

    // NFS-e: tabela param_nfse
    const param_nfse = await ParamNFSe.findAll();
    const nfse_default = [
        'NFS-e Canceladas',
        'NFS-e Emitidas',
    ]

    // Fotos: tabela parametros
    const param_fotos = await Parametros.findAll();

    let cte = await GetSize(param_cte, cte_default)
    let mfde = await GetSize([], mfde_default)
    let nfe = await GetSize(param_nfe, nfe_default)
    let nfse = await GetSize(param_nfse, nfse_default)
    let fotos = await GetSize(param_fotos, [''], false)
    let total = cte+mfde+nfe+nfse+fotos

    res.json({
        cte,
        mfde,
        nfe,
        nfse,
        fotos,
        total
    })
}