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

    if (params.dataInicial && params.dataFinal) {
        where.push({
            mes_emplacamentos: {
                [Op.gte]: params.dataInicial,
                [Op.lte]: params.dataFinal
            }
        });
    }

    if (params.supervisor == 'S') {
        if (params.microrregiao) {
            const microrregiao = await VendMicrorregiao.findOne({ where: { id: params.microrregiao }});
            if(microrregiao) {
                where.push({ 
                    cep: { 
                        [Op.and]: [
                            { [Op.gte]: microrregiao.dataValues.cep_inicial.replaceAll('-','') },
                            { [Op.lte]: microrregiao.dataValues.cep_final.replaceAll('-','') }
                        ]
                    }
                });
            }
        }
    }
    else {
        let where_mr = { vendedor_id: req.userId };
        if (params.microrregiao) where_mr.id = params.microrregiao;
        
        const microrregioes = await VendMicrorregiao.findAll({ where: where_mr });
        if (microrregioes.length > 0) {
            const cepConditions = microrregioes.map(r => ({
                cep: {
                    [Op.and]: [
                        { [Op.gte]: r.dataValues.cep_inicial.replaceAll('-','') },
                        { [Op.lte]: r.dataValues.cep_final.replaceAll('-','') }
                    ]
                }
            }));
            
            where.push({ [Op.or]: cepConditions });
        } else {
            return { "total": 0, "data": [] };
        }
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
    let result = await new Promise((resolve, reject) => {
        form.parse(req, async (err, fields, files) => {
            try {
                var workbook = XLSX.readFile(files.planilha.filepath);
                var sheet_name_list = workbook.SheetNames;
                var xlData = XLSX.utils.sheet_to_json(workbook.Sheets[sheet_name_list[0]]);

                let lista = []
                for (let i = 0; i < xlData.length; i++) {
                    let item = xlData[i]

                    // Processamento da data
                    let mes_emplacamentos = null;
                    const mesKey = Object.keys(item).find(key => key.trim() === "Mês");
                    if (mesKey && item[mesKey]) {
                        let dateValue = item[mesKey];
                        if (dateValue instanceof Date && !isNaN(dateValue)) {
                            mes_emplacamentos = dateValue.toISOString().split('T')[0];
                        } else {
                            var utc_days = Math.floor(dateValue - 25569);
                            var utc_value = utc_days * 86400;
                            var date_info = new Date(utc_value * 1000);
                            if (!isNaN(date_info.getTime())) {
                                mes_emplacamentos = date_info.toISOString().split('T')[0];
                            }
                        }
                    }

                    // Busca pelo chassi
                    const chassiValue = item["Chassi"];

                    if (chassiValue) {
                        const plan = await Planilha.findOne({ where: { chassi: chassiValue } })
                        if (!plan) {
                            let subregiao_id = null;
                            let subgrupo_id = null;

                            // Busca cliente pelo proprietário
                            const proprietarioValue = item["Proprietário"];
                            if (proprietarioValue) {
                                const cliente = await Cliente.findOne({ 
                                    where: { nome: proprietarioValue }
                                });
                                if (cliente) {
                                    const cli_sub = await ClienteSubregiao.findOne({ 
                                        where: { cliente_id: cliente.dataValues.codigo } 
                                    });
                                    if (cli_sub) {
                                        subregiao_id = cli_sub.dataValues.subregiao_id;
                                    }
                                }
                            }

                            // Busca subregiao_cidade pelo cod. ibge
                            const codigoMunicipioValue = item["Codigo Municipio"];
                            if (!subregiao_id && codigoMunicipioValue) {
                                const cidade = await SubregiaoCidade.findOne({ 
                                    where: { ibge: codigoMunicipioValue } 
                                });
                                if (cidade) {
                                    subregiao_id = cidade.dataValues.subregiao_id;
                                }
                            }

                            // Busca subgrupo de produtos
                            const produtoValue = item["Produto"];
                            if (produtoValue) {
                                const subgrupo = await Subgrupo.findOne({ 
                                    where: { descricao: produtoValue, ativo: 'S' } 
                                });
                                if (subgrupo) {
                                    subgrupo_id = subgrupo.dataValues.codigo;
                                }
                            }

                            // Mapeamento dos campos conforme o cabeçalho da planilha
                            lista.push({
                                codigo_municipio: codigoMunicipioValue,
                                mes_emplacamentos,
                                regiao: item["Região"],
                                regiao_estado: item["UF"],
                                municipio: item["Municipio"],
                                fabricante: item["Fabricante"],
                                produto: produtoValue,
                                familia_produtos: item["família"],
                                tipo_veiculo: item["Tipo Veículo"],
                                chassi: chassiValue,
                                placa: item["Placa"],
                                quant: item["Quantidade"],
                                distribuidores: item["Distribuidor"],
                                marca_modelo: item["Modelo"],
                                documento: item["Documento"],
                                proprietario: proprietarioValue,
                                motivo_vendas_perdidas: null, // Não está na planilha
                                observacoes: null, // Não está na planilha
                                atividade_economica: item["Atividade"],
                                endereco: item["Endereço"],
                                bairro: item["Bairro"],
                                cidade: item["Cidade"],
                                estado: item["Estado"],
                                cep: item["CEP"],
                                cel_1: item["TEL-1"],
                                cel_2: item["TEL-2"],
                                cel_3: item["TEL-3"],
                                email_1: item["E-MAIL-1"],
                                email_2: item["E-MAIL-2"],
                                tel_1: item["TEL-1"],
                                tel_2: item["TEL-2"],
                                tel_3: item["TEL-3"],
                                tel_4: null, // Não está na planilha
                                tel_5: null, // Não está na planilha
                                subgrupo_id,
                                subregiao_id
                            })
                        }
                    }
                }
                
                if (lista.length > 0) {
                    await Planilha.bulkCreate(lista);
                }
                resolve({ success: true, message: `Planilha processada com sucesso. ${lista.length} registros inseridos.` });
            } catch (error) {
                console.error("Erro ao processar planilha:", error);
                reject(error);
            }
        })
    })

    return true;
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