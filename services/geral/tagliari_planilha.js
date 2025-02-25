const Op = require('sequelize').Op;
const VendMicrorregiao = require('../../models/vendas/vend_microrregiao');
const MicrorregiaoCidade = require('../../models/vendas/vend_microrregiao_cidade');
const Planilha = require("../../models/geral/tagliari_planilha");
const formidable = require('formidable');
const XLSX = require('xlsx')
const Subgrupo = require('../../models/compra/produto_subgrupo')
const Subregiao = require('../../models/geral/subregiao')
const SubregiaoCidade = require('../../models/geral/subregiao_cidades')
const Cliente = require('../../models/geral/cliente')
const ClienteSubregiao = require('../../models/geral/cliente_subregiao')


module.exports.list = async params => {
    if (typeof params.offset === 'undefined') {
		var offset = 0;
	} else {
		var offset = parseInt(params.offset);
	}
	if (typeof params.limit === 'undefined') {
		var limit = 100;
	} else {
		var limit = parseInt(params.limit);
	}

	var campo = "mes_emplacamentos";
	var ordem = "desc";
	if (typeof params.ordem !== 'undefined') {
		var req_ordem = JSON.parse(params.ordem);
		if (typeof req_ordem[0].campo !== 'undefined') {
			campo = req_ordem[0].campo;
		}
		if (typeof req_ordem[0].ordem !== 'undefined') {
			var ordem = req_ordem[0].ordem;
		}
	}

	var where = [];
	if (typeof params.texto !== 'undefined' && params.texto != '') {
        let mes = params.texto.split('/')
        mes = mes[1] + '-' + mes[0] + '-01'
		where.push({ [Op.or]: {
            chassi: { [Op.like]: `%${params.texto}%` },
            placa: { [Op.like]: `%${params.texto}%` },
            produto: { [Op.like]: `%${params.texto}%` },
            proprietario: { [Op.like]: `%${params.texto}%` },
            cidade: { [Op.like]: `%${params.texto}%` },
            estado: { [Op.like]: `%${params.texto}%` },
            mes_emplacamentos: { [Op.like]: `%${mes}%` },
        }});
	}

    if (params.supervisor == 'S')
    {
        if (params.microrregiao) {
            const microrregiao = await VendMicrorregiao.findOne({ where: { id: params.microrregiao }})
            if(microrregiao) {
                where.push({ [Op.and]: { cep: { [Op.gte]: microrregiao.dataValues.cep_inicial.replaceAll('-','') }}});
                where.push({ [Op.and]: { cep: { [Op.lte]: microrregiao.dataValues.cep_final.replaceAll('-','') }}});
            }
        }
    }
    else
    {
        let where_mr = { vendedor_id: req.userId }
        if (params.microrregiao) where_mr.id = params.microrregiao
        
        const microrregioes = await VendMicrorregiao.findAll({ where: where_mr})
        if (microrregioes.length > 0)
        
            await microrregioes.map(r=>{
                where.push({ [Op.or]: [
                    { [Op.and]: { cep: { [Op.gte]: r.dataValues.cep_inicial.replaceAll('-','') }}},
                    { [Op.and]: { cep: { [Op.lte]: r.dataValues.cep_final.replaceAll('-','') }}}
                ]})
            })
        
        else return { "total": 0, "data": [] };
        
    }

	let query = null;
	if (limit == -1)
		query = { where: where, order: [[campo, ordem]] }
	else
		query = { where: where, offset: offset, limit: limit, order: [[campo, ordem]] }

    let linhas = await Planilha.findAll(query) 
    await linhas.map(async linha=>{
        linha = linha.dataValues
        
        linha.subregiao = await Subregiao.findOne({ where: {codigo: linha.subregiao_id}})
        if (linha.subgrupo_id == null)
        {
            let subgrupo = await Subgrupo.findOne({ where: { descricao: linha.produto, ativo: 'S' }})
            if (subgrupo)
            {
                linha.subgrupo_id = subgrupo.dataValues.codigo
                await this.update(linha)
            }
        }
    })
    
	return { 
        "total": await Planilha.count({ where }),
        "data": linhas
    }
}

module.exports.detail = async id => {
    let planilha = await Planilha.findOne({ where: { chassi: id } })
    if (planilha)
    {
        planilha = planilha.dataValues
        planilha.subregiao = await Subregiao.findOne({ where: {codigo: planilha.subregiao_id}})
    }
    
    return planilha
}

module.exports.upload = async req => {
    var form = new formidable.IncomingForm();
    let result = await new Promise((resolve, reject)=>{
        form.parse(req, async (err, fields, files) => {
            var workbook = XLSX.readFile(files.planilha.filepath);
            var sheet_name_list = workbook.SheetNames;
            var xlData = XLSX.utils.sheet_to_json(workbook.Sheets[sheet_name_list[0]]);

            let lista = []
            for(let i = 0; i < xlData.length; i++)
            {
                let item = xlData[i]

                const mesKey = Object.keys(item).find(key => key.toLowerCase().includes("mês"));

                if (mesKey && item[mesKey]) {
                    let dateValue = item[mesKey];

                    // Se o valor já for uma data, usa diretamente
                    if (dateValue instanceof Date && !isNaN(dateValue)) {
                        mes_emplacamentos = dateValue.toISOString().split('T')[0];
                    } else {
                        // Tenta converter o número do Excel em data
                        var utc_days  = Math.floor(dateValue - 25569);
                        var utc_value = utc_days * 86400;
                        var date_info = new Date(utc_value * 1000);

                        // Verifica se a conversão funcionou
                        if (!isNaN(date_info.getTime())) {
                            mes_emplacamentos = date_info.toISOString().split('T')[0];
                        } else {
                            mes_emplacamentos = null; // Ou um valor padrão
                        }
                    }
                } else {
                    mes_emplacamentos = null; // Ou um valor padrão
                }
                
                const plan = await Planilha.findOne({ where: { chassi: item.CHASSI }})
                if (!plan) {
                    // subregião
                    let subregiao_id = null

                    // Busca cliente pela razao_social
                    const cliente = await Cliente.findOne({ where: {nome: item['PROPRIETÁRIO']}})
                    if (cliente)
                    {
                        const cli_sub = await ClienteSubregiao.findOne({ where: {cliente_id: cliente.dataValues.codigo}})
                        if (cli_sub)
                            subregiao_id = cli_sub.dataValues.subregiao_id

                    }
                    
                    // busca subregiao_cidade pelo cod. ibge
                    if (!subregiao_id)
                    {
                        const cidade = await SubregiaoCidade.findOne({ where: {ibge: item['CODIGO MUNICIPIO']}})
                        if (cidade && !subregiao_id)
                            subregiao_id = cidade.dataValues.subregiao_id

                    }
                    

                    // subgrupo de produtos
                    let subgrupo_id = null
                    const subgrupo = await Subgrupo.findOne({ where: { descricao: item.PRODUTO, ativo: 'S' }})
                    if (subgrupo)
                        subgrupo_id = subgrupo.dataValues.codigo
                    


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
                        subgrupo_id,
                        subregiao_id
                    })
                }
            }
            
            await Planilha.bulkCreate(lista)
            resolve(fields);
        })
    })

    return true
}

module.exports.update = async params => {
    const id = params.chassi;
	const foundItem = await Planilha.findOne({ where: { chassi: params.chassi } });
	if (!foundItem) {
		throw new Error(`Planilha ${id} não encontrada.`)
	}

	await foundItem.update(params)
		.then(num => {
			if (num) {
				return { message: `Planilha ${id} atualizada.` }
			} else {
				throw new Error(`Planilha ${id} não foi encontrado ou algum dado não pôde ser alterada!`);
			}
		})
		.catch(err => {
			throw new Error("Erro na atualização da planilha " + id);
		});

}