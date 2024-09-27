const Sequelize = require('sequelize');
const Op = require('sequelize').Op;
const http = require('http')
const formidable = require('formidable');
const XLSX = require('xlsx')
const fs = require('fs');
const Planilha = require("../../models/geral/tagliari_planilha");
const VendMicrorregiao = require('../../models/vendas/vend_microrregiao');


module.exports.index = async function (req, res) {
	if (typeof req.query.offset === 'undefined') {
		var offset = 0;
	} else {
		var offset = parseInt(req.query.offset);
	}
	if (typeof req.query.limit === 'undefined') {
		var limit = 100;
	} else {
		var limit = parseInt(req.query.limit);
	}

	var campo = "mes_emplacamentos";
	var ordem = "desc";
	if (typeof req.query.ordem !== 'undefined') {
		var req_ordem = JSON.parse(req.query.ordem);
		if (typeof req_ordem[0].campo !== 'undefined') {
			campo = req_ordem[0].campo;
		}
		if (typeof req_ordem[0].ordem !== 'undefined') {
			var ordem = req_ordem[0].ordem;
		}
	}

	var where = [];
	if (typeof req.query.texto !== 'undefined' && req.query.texto != '') {
        let mes = req.query.texto.split('/')
        mes = mes[1] + '-' + mes[0] + '-01'
		where.push({ [Op.or]: {
            chassi: { [Op.like]: `%${req.query.texto}%` },
            placa: { [Op.like]: `%${req.query.texto}%` },
            produto: { [Op.like]: `%${req.query.texto}%` },
            proprietario: { [Op.like]: `%${req.query.texto}%` },
            cidade: { [Op.like]: `%${req.query.texto}%` },
            estado: { [Op.like]: `%${req.query.texto}%` },
            mes_emplacamentos: { [Op.like]: `%${mes}%` },
        }});
	}

    if (req.supervisor == 'S')
    {
        if (req.query.microrregiao) {
            const microrregiao = await VendMicrorregiao.findOne({ where: { id: req.query.microrregiao }})
            if(microrregiao) {
                where.push({ [Op.and]: { cep: { [Op.gte]: microrregiao.dataValues.cep_inicial.replaceAll('-','') }}});
                where.push({ [Op.and]: { cep: { [Op.lte]: microrregiao.dataValues.cep_final.replaceAll('-','') }}});
            }
        }
    }
    else
    {
        let where_mr = { vendedor_id: req.userId }
        if (req.query.microrregiao) where_mr.id = req.query.microrregiao
        
        const microrregioes = await VendMicrorregiao.findAll({ where: where_mr})
        if (microrregioes.length > 0)
        
            await microrregioes.map(r=>{
                where.push({ [Op.or]: [
                    { [Op.and]: { cep: { [Op.gte]: r.dataValues.cep_inicial.replaceAll('-','') }}},
                    { [Op.and]: { cep: { [Op.lte]: r.dataValues.cep_final.replaceAll('-','') }}}
                ]})
            })
        
        else return res.json({ "total": 0, "data": [] });
        
    }

	let query = null;
	if (limit == -1)
		query = { where: where, order: [[campo, ordem]] }
	else
		query = { where: where, offset: offset, limit: limit, order: [[campo, ordem]] }

	res.json({ 
        "total": await Planilha.count({ where }),
        "data": await Planilha.findAll(query)
    });
}

module.exports.read = async function (req, res) {
	res.json(
        await Planilha.findOne({ where: { chassi: req.params.id } })
    );
}

module.exports.update = async (req, res) => {
	const id = req.params.id;

	const foundItem = await Planilha.findOne({ where: { chassi: id } });
	if (!foundItem) {
		res.send({
			message: `Planilha ${id} não encontrada.`
		});
	}

	await foundItem.update(req.body)
		.then(num => {
			if (num) {
				res.send({
					message: `Planilha ${id} atualizada.`
				});
			} else {
				res.send({
					message: `Planilha ${id} não foi encontrado ou algum dado não pôde ser alterada!`
				});
			}
		})
		.catch(err => {
			res.status(500).send({
				message: "Erro na atualização da planilha " + id
			});
		});

};

module.exports.upload = async (req, res) => {
    var form = new formidable.IncomingForm();
    form.parse(req, async (err, fields, files) => {
        var workbook = XLSX.readFile(files.planilha.filepath);
        var sheet_name_list = workbook.SheetNames;
        var xlData = XLSX.utils.sheet_to_json(workbook.Sheets[sheet_name_list[1]]);

        let lista = []
        for(let i = 0; i < xlData.length; i++)
        {
            let item = xlData[i]

            var utc_days  = Math.floor(item['MÊS EMPLACAMENTOS'] - 25569);
            var utc_value = utc_days * 86400;                                        
            var date_info = new Date(utc_value * 1000);
            let mes_emplacamentos = date_info.toJSON().split('T')[0]
            
            const plan = await Planilha.findOne({ where: { chassi: item.CHASSI }})
            if (!plan) {

                lista.push({
                    codigo_municipio: item['CODIGO MUNICIPIO'],
                    mes_emplacamentos,
                    regiao: item.REGIAO,
                    regiao_estado: item.ESTADO,
                    municipio: item.MUNICIPIO,
                    fabricante: item.FABRICANTE,
                    produto: item.PRODUTO,
                    familia_produtos: item['FAMÍLIA DE PRODUTOS'],
                    tipo_veiculo: item['TIPO VEICULO'],
                    chassi: item.CHASSI,
                    placa: item.PLACA,
                    quant: item.QUANT,
                    distribuidores: item.DISTRIBUIDORES,
                    marca_modelo: item['MARCA/MODELO'],
                    documento: item['DOCUMENTO '],
                    proprietario: item['PROPRIETÁRIO'],
                    motivo_vendas_perdidas: item['MOTIVO VENDAS PERDIDAS'],
                    observacoes: item['OBSERVAÇÕES'],
                    atividade_economica: item['Atividade Economica'],
                    endereco: item['ENDEREÇO'],
                    bairro: item.BAIRRO,
                    cidade: item.CIDADE,
                    estado: item.ESTADO,
                    cep: item.CEP,
                    cel_1: item['CEL 1'],
                    cel_2: item['CEL 2'],
                    cel_3: item['CEL 3'],
                    email_1: item['EMAIL 1'],
                    email_2: item['EMAIL 2'],
                    tel_1: item['TEL 1'],
                    tel_2: item['TEL 2'],
                    tel_3: item['TEL 3'],
                    tel_4: item['TEL 4'],
                    tel_5: item['TEL 5'],
                })
            }
        }

        await Planilha.bulkCreate(lista)
            .then(function (result) {
                res.json({
                    message: "Arquivo processado com sucesso"
                })
            })
            .catch(function (err) {
                console.log(err)
                res.status(400).json({ message: err.message });
            });
        
    })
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