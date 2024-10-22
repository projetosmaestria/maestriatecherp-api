const Sequelize = require('sequelize');
const http = require('http')
const formidable = require('formidable');
const XLSX = require('xlsx')
const fs = require('fs');
const Planilha = require("../../models/geral/tagliari_planilha");

const TaglariPlanilhaService = require('../../services/geral/tagliari_planilha')


module.exports.index = async function (req, res) {
    let params = req.query
    params.supervisor = req.supervisor

	res.json(await TaglariPlanilhaService.list(params));
}

module.exports.read = async function (req, res) {
	res.json(
        await TaglariPlanilhaService.detail(req.params.id)
    );
}

module.exports.update = async (req, res) => {
    try {
        res.json(await TaglariPlanilhaService.update(req.body))
    }
    catch(err) {
        res.status(500).send({
            message: err.message
        });
    }
};

module.exports.upload = async (req, res) => {
    try {
        res.json(await TaglariPlanilhaService.upload(req));
    }
    catch(err) {
        res.status(500).json({ message: err.message });
    }
}

module.exports.download = async (req, res) => {
    const filename = req.params.filename;

    let data = []
    let itens = await Planilha.findAll({ where: { mes_emplacamentos: filename.split('.')[0] }})

    for(let i = 0; i < itens.length; i++)
    {
        data.push({
            'CODIGO MUNICIPIO': itens[i].dataValues.codigo_municipio,
            'MÊS EMPLACAMENTOS': itens[i].dataValues.mes_emplacamentos,
            'REGIAO': itens[i].dataValues.regiao,
            'ESTADO': itens[i].dataValues.regiao_estado,
            'MUNICIPIO': itens[i].dataValues.municipio,
            'FABRICANTE': itens[i].dataValues.fabricante,
            'PRODUTO': itens[i].dataValues.produto,
            'FAMÍLIA DE PRODUTOS': itens[i].dataValues.familia_produtos,
            'TIPO VEICULO': itens[i].dataValues.tipo_veiculo,
            'CHASSI': itens[i].dataValues.chassi,
            'PLACA': itens[i].dataValues.placa,
            'QUANT': itens[i].dataValues.quant,
            'DISTRIBUIDORES': itens[i].dataValues.distribuidores,
            'MARCA/MODELO': itens[i].dataValues.marca_modelo,
            'DOCUMENTO ': itens[i].dataValues.documento,
            'PROPRIETÁRIO': itens[i].dataValues.proprietario,
            'MOTIVO VENDAS PERDIDAS': itens[i].dataValues.motivo_vendas_perdidas,
            'OBSERVAÇÕES': itens[i].dataValues.observacoes,
            'Atividade Economica': itens[i].dataValues.atividade_economica,
            'ENDEREÇO': itens[i].dataValues.endereco,
            'BAIRRO': itens[i].dataValues.bairro,
            'CIDADE': itens[i].dataValues.cidade,
            'ESTADO': itens[i].dataValues.estado,
            'CEP': itens[i].dataValues.cep,
            'CEL 1': itens[i].dataValues.cel_1,
            'CEL 2': itens[i].dataValues.cel_2,
            'CEL 3': itens[i].dataValues.cel_3,
            'EMAIL 1': itens[i].dataValues.email_1,
            'EMAIL 2': itens[i].dataValues.email_2,
            'TEL 1': itens[i].dataValues.tel_1,
            'TEL 2': itens[i].dataValues.tel_2,
            'TEL 3': itens[i].dataValues.tel_3,
            'TEL 4': itens[i].dataValues.tel_4,
            'TEL 5': itens[i].dataValues.tel_5,
        })
    }

    const wb = XLSX.utils.book_new();                     // create workbook
    const ws = XLSX.utils.json_to_sheet(data);            // convert data to sheet
    XLSX.utils.book_append_sheet(wb, ws, 'users_sheet');  // add sheet to workbook

    const wb_opts = {bookType: 'xlsx', type: 'binary'};   // workbook options
    XLSX.writeFile(wb, filename, wb_opts);                // write workbook file

    const stream = fs.createReadStream(filename);         // create read stream
    stream.pipe(res);                                     // send to client
}

module.exports.meses = async function (req, res) {
	let result = await Planilha.findAll({
        attributes: [Sequelize.fn('DISTINCT', Sequelize.col('mes_emplacamentos')) ,'mes_emplacamentos'],
        order: [['mes_emplacamentos', 'desc']]
    })
    
    let meses = []
    await result.map(r=>{
        meses.push(
            r.dataValues.mes_emplacamentos
        )
    })
    
	res.json(meses);
}