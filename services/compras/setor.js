const Op = require('sequelize').Op;
const Setor = require('../../models/compra/setor');
const Produto = require('../../models/compra/produto');
const ProdutoSetor = require('../../models/compra/produto_setor');
const SetorVendedor = require('../../models/compra/setores_vendedor');
const helper = require('../../utils/helper.util');
const Parametros = require('../../models/parametro/parametros');
const db_principal = require('../../databases/sq_principal');
const db_producao = require('../../databases/sq_producao');
const Colaborador = require('../../models/vendas/colaborador');

module.exports.list = async function(params) {
    try {
        const usuario = await Colaborador.findOne({ where: { codigo: params.userId } });

        var where = [];
        if (typeof params.texto !== 'undefined' && params.texto != '') {
            let txt = params.texto
            if(['"',',','.','+','-','*'].includes(txt.substring(txt.length-1)) && !isNaN(parseInt(txt))){
                where.push({ [Op.and]: { codigo: helper.verificarDecodificarPk(txt.substring(0,txt.length-1)) }});
            }else{
                where = helper.buscaTexto(txt, ['nome'])
            }
        }
        
        if ((typeof params.vendedor !== 'undefined' && params.vendedor != '') || usuario.supervisor == 'N') {
            if (typeof params.vendedor === 'undefined' || params.vendedor == '') {
                params.vendedor = params.userId;
            } 

            let setVend = await SetorVendedor.findAll({ where: {vendedor: params.vendedor }})
            
            let ids = []
            for(let i = 0; i < setVend.length; i++){
                ids.push(setVend[i].dataValues.setor)
            }

            if(ids.length > 0){
                where.push({ [Op.and]: { codigo: { [Op.in]: ids }}})
            }
        }
        
        if (typeof params.filial !== 'undefined' && params.filial != '') {
            where.push({ [Op.and]: { filial: params.filial } })
        }

        let where_setores = helper.criaCondicaoLista(params, where);
        let setores = await Setor.findAll(where_setores);
        
        let lista_setores = []
        if(params.token_api.permitir_todos_setores == 'N'){
            for(let x = 0; x < setores; x++){
                for(let i = 0; i < params.token_api.setores; i++){
                    if(setores[x].codigo == params.token_api.setores[i].setor_id){
                        lista_setores.push(setores[x])
                    }
                }
            }
            
            return lista_setores
        }else{
            return setores
        }
    }catch(erro){
        throw erro
    }
}

module.exports.details = async function(params) {
	const setor = await Setor.findOne({ where: { codigo: params.codigo }});

    if(setor != null){
        if(params.token_api.permitir_todos_setores == 'N'){
            for(let i = 0; i < params.token_api.setores; i++){
                if(setor.codigo == params.token_api.setores[i].setor_id){
                    return setor
                }
            }
        }
    }

    return setor
}

module.exports.create = async function(setor) {
	try{
    	let datetime = new Date().toISOString().split('T')
		let data = datetime[0];
		
		setor.data_cadastro = data
        setor.padrao_producao = (typeof setor.padrao_producao === 'undefined') ? "" : setor.padrao_producao;
        setor.padrao_venda = (typeof setor.padrao_producao === 'undefined') ? "" : setor.padrao_producao;
        setor.padrao_compra = (typeof setor.padrao_producao === 'undefined') ? "" : setor.padrao_producao;

		const setoresSalvo = await Setor.create(setor)
		
        const produtos = await Produto.findAll({ where: { ativo: "S" }, include: [{ model: UnidadeProduto, as: 'unidade_produto', where: { padr_ent: 'S' } }] });
        const bulk_produtos = [];
        produtos.forEach(async produto => {
            bulk_produtos.push({
                    produto: produto.codigo,
                    setor: setoresSalvo.codigo,
                    id_unid_prod: produto.unidade_produto.codigo,
                    fator_qtde: produto.unidade_produto.fator_qtde,
                    estoque: 0,
                    local_produto: '',
                    estoque_minimo: 0
            });
        });
	
        ProdutoSetor.bulkCreate(bulk_produtos)
            .then(function (response) {
                res.json(setor);
            })
            .catch(function (error) {
                console.log(error);
                res.status(500).send({
                    message: "Erro no cadastro do setor."
                });
            });
        
            return await this.details(setoresSalvo);
        }catch(erro){
            throw erro
        }
}

module.exports.update = async function(setor) {
	try{
		const foundItem = await Setor.findOne({ where: { codigo: setor.codigo } });
		
		if (!foundItem) {
			throw `Setor ${id} não encontrado.`
		}

		delete setor.data_cadastro

		return await foundItem.update(setor)
			.then(async result => {
				return await result.dataValues;
			})
			.catch(err => {
				throw err
			});
	}catch(erro){
		throw erro
	}
}

module.exports.delete = async function(ids) {
	try{
	    await Setor.destroy({ where: { codigo: { [Op.in]: ids } }})
            .then(result => {
                ProdutoSetor.destroy({ where: { setor: { [Op.in]: ids } } })
                .then(() => {
                    Setor.destroy({ where: { codigo: { [Op.in]: ids } } });
                })
                .catch(erro => {
                    throw erro
                });
                return result
            })
            .catch(erro => {
                throw erro
            })
	}catch(erro){
		throw erro
	}
}

module.exports.getEstoqueReal = async function (produto, setor, empresa, ent_sai = 'S') {
    try {
        var fEstoqueGeral = 0;
        var fProdVenda = 0;
        var fProdCompra = 0;
        var fMvtoTransferenciaEnt = 0;
        var fMvtoTransferenciaSai = 0;
        var fProdOrcamentoVenda = 0;
        var fAjusteEmpenhoProducao = 0;
        var fAcabEmMont = 0;
        var fSubEmMont = 0;
        var fSubEmPed = 0;
        var fProdOrdemServicoAprovada = 0;

        const parametros = await Parametros.findOne();
        var formula_estoque_real = (parametros && parametros.dataValues && parametros.dataValues.formula_estoque_real)
            ? parametros.dataValues.formula_estoque_real
            : "";

        if (!formula_estoque_real || formula_estoque_real.trim() === "") {
            return await funEstoqueGeral(produto, setor, ent_sai);
        }
        
        //Somar
        if (formula_estoque_real.includes("funEstoqueGeral") || formula_estoque_real.includes("funEstoqueAtual")) {
            fEstoqueGeral += await funEstoqueGeral(produto, setor, ent_sai);
        }

        if (formula_estoque_real.includes("funAcabEmMont")) {
            fAcabEmMont += await funAcabEmMont(produto, setor);
        }

        if (formula_estoque_real.includes("funProdCompra")) {
            fProdCompra += await funProdCompra(produto, setor);
        }

        //Subtrair
        if (formula_estoque_real.includes("funProdVenda")) {
            fProdVenda += await funProdVenda(produto, setor, empresa);
        }

        if (formula_estoque_real.includes("funProdOrdemServico")) {
            fProdOrdemServicoAprovada += await funProdOrdemServicoAprovada(produto, setor, empresa);
        }

        if (formula_estoque_real.includes("funProdOrcamentoVenda")) {
            fProdOrcamentoVenda += await funProdOrcamentoVenda(produto, setor, empresa);
        }

        if (formula_estoque_real.includes("funMvtoTransferenciaSai")) {
            //Somar
            fMvtoTransferenciaEnt += await funMvtoTransferenciaEntrada(produto, setor);
            //Subtrair
            fMvtoTransferenciaSai += await funMvtoTransferenciaSai(produto, setor);
        }

        if (formula_estoque_real.includes("funAjusteEmpenhoProducao")) {
            fAjusteEmpenhoProducao += await funAjusteEmpenhoProducao(produto, setor);
        }

        if (formula_estoque_real.includes("funSubEmMont")) {
            fSubEmMont += await funSubEmMont(produto, setor);
        }

        if (formula_estoque_real.includes("funSubEmPed")) {
            fSubEmPed += await funSubEmPed(produto, setor);
        }

        //Resultado
        return fEstoqueGeral + fAcabEmMont + fProdCompra + fMvtoTransferenciaEnt
            - fMvtoTransferenciaSai - fProdVenda - fProdOrdemServicoAprovada - fProdOrcamentoVenda - fAjusteEmpenhoProducao
            - fSubEmMont - fSubEmPed;
    } catch (erro) {
        console.error("Erro ao calcular estoque real para produto " + produto + ":", erro);
        try {
            return await funEstoqueGeral(produto, setor, ent_sai);
        } catch (e) {
            return 0;
        }
    }
}

async function funEstoqueGeral(produto, setor, ent_sai = 'S') {
    var query = '';
    var fator = 1;

    query += 'SELECT FATOR_QTDE FROM ' + process.env.DB_PREFIX + '_publico.unid_prod WHERE PRODUTO = ' + produto;

    if (ent_sai == 'S')
        query += ' AND unid_prod.PADR_SAI = "S"';
    else
        query += ' AND unid_prod.PADR_ENT = "S"';

    let data_unid_prod = await db_principal.query(query);
    data_unid_prod = data_unid_prod[0];

    if (data_unid_prod.length > 0) {
        fator = data_unid_prod[0].FATOR_QTDE;
    }

    query = 'SELECT SUM(COALESCE(PS.ESTOQUE * PS.FATOR_QTDE, 0)) AS ESTOQUE, PS.FATOR_QTDE ' +
        ' FROM ' + process.env.DB_PREFIX + '_principal.prod_setor PS ' +
        ' WHERE PS.PRODUTO = ' + produto +
        ' AND PS.LIG_COD_REFERENCIA = 0' +
        ' AND PS.SETOR = ' + setor +
        ' GROUP BY PS.PRODUTO, PS.FATOR_QTDE';

    let data_prod_setor = await db_principal.query(query); 
    data_prod_setor = data_prod_setor[0];

    if (data_prod_setor.length > 0) {
        return parseFloat(data_prod_setor[0].ESTOQUE) / parseFloat(fator);
    } else {
        return 0;
    }
}

async function funAcabEmMont(produto, setor) {
    var query = '';

    query = 'SELECT SUM(PL.QTDE - PL.PRODUZIDO) AS TOTAL ' +
        ' FROM ' + process.env.DB_PREFIX + '_principal.pro_lote AS PL ' +
        ' LEFT OUTER JOIN cad_lote AS L ON L.CODIGO = PL.LOTE ' +
        ' WHERE L.SITUACAO = "A"  ' +
        ' AND PL.PRODUTO = ' + produto +
        ' AND L.ORIGEM = ' + setor +
        ' GROUP BY PL.PRODUTO';
   
    let data_pro_lote = await db_principal.query(query);
    data_pro_lote = data_pro_lote[0];
    
    if (data_pro_lote.length > 0) {
        return parseFloat(data_pro_lote[0].TOTAL);
    } else {
        return 0;
    }
}

async function funProdCompra(produto, setor) {
    var query = '';

    query += 'SELECT SUM(If(PC.QTDE_SEPARADA > (PC.QUANTIDADE - PC.QTDE_MOV), PC.QTDE_SEPARADA, (PC.QUANTIDADE - PC.QTDE_MOV)) * PC.FATOR_QTDE) AS TOTAL ' +
        ' FROM ' + process.env.DB_PREFIX + '_principal.cad_comp AS CC ' +
        ' LEFT OUTER JOIN pro_comp AS PC ON PC.ORDEM = CC.CODIGO ' +
        ' WHERE CC.SITUACAO IN ("AI", "AP", "FP") ' +
        ' AND PC.APROVADO = "A" ' +
        ' AND PC.PRODUTO = ' + produto +
        ' AND CC.SETOR = ' + setor +
        ' GROUP BY PC.PRODUTO';

    let data_cad_comp = await db_principal.query(query);
    data_cad_comp = data_cad_comp[0];

    if (data_cad_comp.length > 0) {
        return parseFloat(data_cad_comp[0].TOTAL);
    } else {
        return 0;
    }
}

async function funProdVenda(produto, setor, empresa) {
    var query = '';

    query +=
        ' Select Sum((If(PO.QTDE_SEPARADA > (PO.QUANTIDADE - PO.QTDE_MOV), PO.QTDE_SEPARADA, (PO.QUANTIDADE - PO.QTDE_MOV)) * PO.FATOR_QTDE) * If(CO.TIPO = "5", -1, 1)) As TOTAL ' +
        ' From ' + process.env.DB_PREFIX + '_principal.cad_orca As CO ' +
        ' Left Outer Join pro_orca As PO On PO.ORCAMENTO = CO.CODIGO ' +
        ' Left Outer Join empresas As E On E.FILIAL = If(CO.FILIAL > 0, CO.FILIAL, ' + empresa + ') ' +
        ' Left Join setores s on s.codigo = CO.SETOR ' +
        ' Where CO.SITUACAO In ("AI", "AP", "FP") ' + //Aprovado Integral, Aprovado Parcial, Faturado Parcial
        ' And ((E.MONT_FATUR <> "S" And PO.APROVADO In ("A", "C", "G", "P")) ' +
        ' Or (E.MONT_FATUR = "S" And PO.APROVADO In ("A", "C", "G"))) ' + //Desconsidero o Produção porque deduzo q será produzido...
        ' And PO.PRODUTO = ' + produto +
        ' And CO.SETOR = ' + setor +
        ' Group By PO.PRODUTO';

    let data_cad_orca = await db_principal.query(query);
    data_cad_orca = data_cad_orca[0];

    if (data_cad_orca.length > 0) {
        return parseFloat(data_cad_orca[0].TOTAL);
    } else {
        return 0;
    }
}

async function funProdOrdemServicoAprovada(produto, setor, empresa) {
    var query = '';

    query +=
        ' Select Sum((If(PO.QTDE_SEPARADA > (PO.QUANTIDADE - PO.QTDE_MOV), PO.QTDE_SEPARADA, (PO.QUANTIDADE - PO.QTDE_MOV)) * PO.FATOR_QTDE) * If(CO.TIPO = "5", -1, 1)) As TOTAL ' +
        ' From ' + process.env.DB_PREFIX + '_principal.cad_orca As CO ' +
        ' Left Outer Join pro_orca As PO On PO.ORCAMENTO = CO.CODIGO ' +
        ' Left Outer Join empresas As E On E.FILIAL = If(CO.FILIAL > 0, CO.FILIAL, ' + empresa + ') ' +
        ' Left Join setores s on s.codigo = CO.SETOR ' +
        ' Where CO.SITUACAO = "EA" ' + //Aprovado Integral,
        ' AND CO.DATA_APROV <> "0000-00-00" ' +
        ' AND CO.TIPO = 3 ' +
        ' And PO.APROVADO = "A" ' +
        ' And PO.PRODUTO = ' + produto +
        ' And CO.SETOR = ' + setor +
        ' Group By PO.PRODUTO';

    let data_cad_orca = await db_principal.query(query);
    data_cad_orca = data_cad_orca[0];

    if (data_cad_orca.length > 0) {
        return parseFloat(data_cad_orca[0].TOTAL);
    } else {
        return 0;
    }
}

async function funProdOrcamentoVenda(produto, setor, empresa) {
    var query = '';

    query += 'Select Sum((If(PO.QTDE_SEPARADA > (PO.QUANTIDADE - PO.QTDE_MOV), PO.QTDE_SEPARADA, (PO.QUANTIDADE - PO.QTDE_MOV)) * PO.FATOR_QTDE) * If(CO.TIPO = "5", -1, 1)) As TOTAL ' +
        ' From ' + process.env.DB_PREFIX + '_principal.cad_orca As CO ' +
        ' Left Outer Join pro_orca As PO On PO.ORCAMENTO = CO.CODIGO ' +
        ' Left Outer Join empresas As E On E.FILIAL = If(CO.FILIAL > 0, CO.FILIAL, ' + empresa + ') ' +
        ' Left Join setores s on s.codigo = CO.SETOR ' +
        ' Where CO.SITUACAO In ("EA") ' + //Em Aberto
        ' And ((E.MONT_FATUR <> "S" And PO.APROVADO In ("A", "C", "G", "P")) ' +
        ' Or (E.MONT_FATUR = "S" And PO.APROVADO In ("A", "C", "G"))) ' + //Desconsidero o Produção porque deduzo q será produzido...
        ' And PO.PRODUTO = ' + produto +
        ' And CO.SETOR = ' + setor +
        ' Group By PO.PRODUTO';

    let data_cad_orca = await db_principal.query(query);
    data_cad_orca = data_cad_orca[0];
    
    if (data_cad_orca.length > 0) {
        return parseFloat(data_cad_orca[0].TOTAL);
    } else {
        return 0;
    }
}

async function funMvtoTransferenciaEntrada(produto, setor) {
    var query = '';

    query += 'Select Sum(PM.QUANTIDADE) As TOTAL ' +
        ' From ' + process.env.DB_PREFIX + '_principal.prod_movint As PM ' +
        ' Left Outer Join movinterno As M On M.CODIGO = PM.CODIGO ' +
        ' Where M.SITUACAO = "A" ' +
        ' And M.TIPO_MOV = "T" ' + //Transferências
        ' And PM.PRODUTO = ' + produto +
        ' And M.DESTINO = ' + setor +
        ' Group By PM.PRODUTO';

    let data_prod_movint = await db_principal.query(query);
    data_prod_movint = data_prod_movint[0];

    if (data_prod_movint.length > 0) {
        return parseFloat(data_prod_movint[0].TOTAL);
    } else {
        return 0;
    }
}

async function funMvtoTransferenciaSai(produto, setor) {
    var query = '';

    query += 'Select Sum(PM.QUANTIDADE) As TOTAL ' +
        ' From ' + process.env.DB_PREFIX + '_principal.prod_movint As PM ' +
        ' Left Outer Join movinterno As M On M.CODIGO = PM.CODIGO ' +
        ' Where M.SITUACAO = "A" ' +
        ' And M.TIPO_MOV = "T" ' + //Transferências
        ' And PM.PRODUTO = ' + produto +
        ' And M.ORIGEM = ' + setor +
        ' Group By PM.PRODUTO';

    let data_prod_movint = await db_principal.query(query);
    data_prod_movint = data_prod_movint[0];
    
    if (data_prod_movint.length > 0) {
        return parseFloat(data_prod_movint[0].TOTAL);
    } else {
        return 0;
    }
}

async function funAjusteEmpenhoProducao(produto, setor) {
    var query = '';

    query += 'Select ' +
        ' Sum( if(coalesce(PP.utilizado,0) + coalesce(PP.perdido,0)=0, ' +
        ' coalesce(PP.QUANTIDADE), (coalesce(PP.utilizado,0) + coalesce(PP.perdido,0))   )) As TOTAL ' +
        ' From ' + process.env.DB_PREFIX + '_producao.ajuste_empenho As PP                               ' +
        ' left join ' + process.env.DB_PREFIX + '_producao.producoes b on (b.codigo = PP.producao)       ' +
        ' Where PP.PRODUTO = ' + produto +
        ' AND PP.SETOR = ' + setor +
        ' and b.situacao = "A"';
    
    let data_ajuste_empenho = await db_producao.query(query);
    data_ajuste_empenho = data_ajuste_empenho[0];
    
    if (data_ajuste_empenho.length > 0) {
        if (data_ajuste_empenho[0].TOTAL == null)
            return 0;
        return parseFloat(data_ajuste_empenho[0].TOTAL);
    } else {
        return 0;
    }
}

async function funSubEmMont(produto, setor) {
    var query = '';

    query += 'Select Sum(CL.QUANTIDADE - CL.QTDE_MONTADA) As TOTAL ' +
        ' From ' + process.env.DB_PREFIX + '_principal.comp_lote As CL ' +
        ' Left Outer Join pro_lote As PL On (PL.LOTE = CL.LOTE And PL.ITEM = CL.ITEM) ' +
        ' Left Outer Join cad_lote As L On L.CODIGO = CL.LOTE ' +
        ' Where L.SITUACAO = "A" ' +
        ' And CL.SUBPRODUTO = ' + produto + ' ' +
        //          'And PL.PEDIDO <= 0 ' +
        ' And L.ORIGEM = ' + setor +
        ' Group By CL.SUBPRODUTO';

    let data_comp_lote = await db_principal.query(query);
    data_comp_lote = data_comp_lote[0];
    
    if (data_comp_lote.length > 0) {
        return parseFloat(data_comp_lote[0].TOTAL);
    } else {
        return 0;
    }
}

async function funSubEmPed(produto, setor) {
    var query = '';

    query += 'Select Sum((CL.QUANTIDADE / (PO.QUANTIDADE * PO.FATOR_QTDE)) * (if(PO.QTDE_SEPARADA > (PO.QUANTIDADE - PO.QTDE_MOV), PO.QTDE_SEPARADA, (PO.QUANTIDADE - PO.QTDE_MOV)) * PO.FATOR_QTDE)) As TOTAL ' +
        ' From comp_orca As CL ' +
        ' Left Outer Join pro_orca As PO On (PO.ORCAMENTO = CL.ORCAMENTO And PO.SEQUENCIA = CL.SEQUENCIA) ' +
        ' Left Outer Join cad_orca As CO On CO.CODIGO = PO.ORCAMENTO ' +
        ' Where CO.SITUACAO In ("AI", "AP", "FP") ' +
        ' And PO.APROVADO In ("A", "G", "C", "P") ' +
        ' And CL.SUBPRODUTO = ' + produto + ' ' +
        ' And CO.SETOR = ' + setor +
        ' Group By CL.SUBPRODUTO';

    let data_comp_orca = await db_principal.query(query);
    data_comp_orca = data_comp_orca[0];
    
    if (data_comp_orca.length > 0) {
        return parseFloat(data_comp_orca[0].TOTAL);
    } else {
        return 0;
    }
}