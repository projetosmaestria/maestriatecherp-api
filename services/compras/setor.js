const Op = require('sequelize').Op;
const Sequelize = require('sequelize');
const Setor = require('../../models/compra/setor');
const Produto = require('../../models/compra/produto');
const ProdutoSetor = require('../../models/compra/produto_setor');
const SetorVendedor = require('../../models/compra/setores_vendedor');
const helper = require('../../utils/helper.util');
const Parametros = require('../../models/parametro/parametros');
const db_principal = require('../../databases/sq_principal');
const db_producao = require('../../databases/sq_producao');
const Colaborador = require('../../models/vendas/colaborador');
const APISaxSetorEstoque = require('../../models/geral/api_sax_setor_estoque');
const bancoEmpresa = require('../../utils/banco_empresa');

const PRINCIPAL = () => '`' + bancoEmpresa.prefixo() + '_principal`';
const EXTRAS_USO = () => [
    [Sequelize.literal(`(SELECT COUNT(*) FROM ${PRINCIPAL()}.prod_setor ps WHERE ps.SETOR = setores.CODIGO AND ps.ESTOQUE <> 0)`), 'qtd_produtos_estoque'],
];
const ORDENS_USO = { qtd_produtos_estoque: Sequelize.literal('qtd_produtos_estoque'), nome: Sequelize.literal('TRIM(setores.NOME)') };

/*
 * Setores do token de API (Parâmetros > API SAX): com "permitir todos os setores" = N, só os setores marcados em
 * parametro_api_sax_setor_estoque. null = sem restrição. (Antes a lista era comparada num laço que nunca rodava e
 * devolvia vazio; a relação também não chegava ao req.token_api, que guarda só as colunas do token.)
 */
async function setoresDoToken(tokenApi) {
    if (!tokenApi || tokenApi.permitir_todos_setores !== 'N') return null;
    const linhas = await APISaxSetorEstoque.findAll({ where: { paramentro_api_sax_id: tokenApi.id }, attributes: ['setor_estoque_id'] });
    return [...new Set(linhas.map((l) => Number(l.get ? l.get('setor_estoque_id') : l.setor_estoque_id)).filter(Boolean))];
}

/*
 * Setores liberados ao colaborador (Colaboradores > Setores, publico.setores_vendedor). Supervisor e acesso restrito
 * veem todos; sem setor liberado, também todos (regra de sempre da lista). Com `vendedor`, os de outro colaborador.
 */
async function setoresDoColaborador(params) {
    const outro = typeof params.vendedor !== 'undefined' && params.vendedor !== '';
    if (!outro) {
        if (params.restrito) return null;
        const supervisor = params.supervisor !== undefined
            ? helper.ehSupervisor(params.supervisor)
            : helper.ehSupervisor(((await Colaborador.findOne({ where: { codigo: params.userId }, attributes: ['supervisor'] })) || {}).supervisor);
        if (supervisor) return null;
    }
    const linhas = await SetorVendedor.findAll({ where: { vendedor: outro ? params.vendedor : params.userId } });
    const ids = linhas.map((l) => l.dataValues ? l.dataValues.setor : l.setor);
    return ids.length ? ids : null;
}

/**
 * Lista de setores (GET /setor). Outras telas usam só texto/filial/ativo/limit; a tela de cadastro (com_uso=S)
 * acrescenta `condicoes` (filtro avançado já compilado), `atributos` (colunas escolhidas), `ordens` (ordenação
 * pelas colunas) e `somente_total`.
 */
module.exports.list = async function(params) {
    try {
        var where = [];
        where = helper.tratarBuscaTextoOuCodigo(params.texto, ['codigo', 'nome'], where);

        const doColaborador = await setoresDoColaborador(params);
        if (doColaborador) where.push({ [Op.and]: { codigo: { [Op.in]: doColaborador } } });

        const doToken = await setoresDoToken(params.token_api);
        if (doToken) where.push({ [Op.and]: { codigo: { [Op.in]: doToken.length ? doToken : [-1] } } });

        // Só os setores das empresas liberadas para o usuário (utils/filiais_usuario.js no controller)
        if (Array.isArray(params.filiais_permitidas)) {
            where.push({ [Op.and]: { filial: { [Op.in]: params.filiais_permitidas.length ? params.filiais_permitidas : [-1] } } })
        }
        if (typeof params.filial !== 'undefined' && params.filial != '') {
            where.push({ [Op.and]: { filial: params.filial } })
        }
        for (const c of params.condicoes || []) where.push(c);

        let where_setores = helper.criaCondicaoLista(params, where);
        // Conta depois de criaCondicaoLista, que acrescenta o filtro de situação (ativo)
        let total = await Setor.count({ where: where_setores.where });
        if (params.somente_total) return Object.assign([], { total });
        // Tela de cadastro (com_uso=S): produtos com estoque de cada setor, colunas escolhidas e ordem por elas
        if (params.com_uso === 'S') {
            where_setores.attributes = { include: [...EXTRAS_USO(), ...(params.atributos || [])] };
            const [campo, direcao] = where_setores.order[0] || [];
            const ordem = ORDENS_USO[campo] || (params.ordens || {})[campo];
            if (ordem) where_setores.order = [[ordem, direcao], ['codigo', 'ASC']];
            else if (campo && !Setor.rawAttributes[campo]) where_setores.order = [['nome', 'ASC']];
        }
        let setores = await Setor.findAll(where_setores);
        setores.total = total;
        return setores;
    }catch(erro){
        throw erro
    }
}

module.exports.details = async function(params) {
	const setor = await Setor.findOne({ where: { codigo: params.codigo }});
    if (setor == null) return null;
    const doToken = await setoresDoToken(params.token_api);
    return doToken && !doToken.includes(Number(setor.codigo)) ? null : setor;
}

module.exports.setoresDoToken = setoresDoToken;
module.exports.setoresDoColaborador = setoresDoColaborador;

// Inclusão, alteração e exclusão: controllers/compra/setor.js

// formulaPropria (opcional): formula no formato do desktop (ex.: a da integracao Magento 2, ou 'funEstoqueAtual' para o saldo do setor)
// no lugar da FORMULA_ESTOQUE_REAL dos parametros do sistema (TEstoqueReal.funEstoqueFormulaCustomizada do desktop)
module.exports.getEstoqueReal = async function (produto, setor, empresa, ent_sai = 'S', formulaPropria = null) {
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

        const parametros = formulaPropria === null ? await Parametros.findOne() : null;
        var formula_estoque_real = formulaPropria !== null ? String(formulaPropria) : (parametros && parametros.dataValues && parametros.dataValues.formula_estoque_real)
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

    query += 'SELECT FATOR_QTDE FROM ' + bancoEmpresa.prefixo() + '_publico.unid_prod WHERE PRODUTO = ' + produto;

    if (ent_sai == 'S')
        query += ' AND unid_prod.PADR_SAI = "S"';
    else
        query += ' AND unid_prod.PADR_ENT = "S"';

    let data_unid_prod = await db_principal.query(query);
    data_unid_prod = data_unid_prod[0];

    if (data_unid_prod.length > 0) {
        // Fator 0 ou vazio vale 1 (regra do desktop e da rotina única de estoque)
        fator = parseFloat(data_unid_prod[0].FATOR_QTDE) > 0 ? data_unid_prod[0].FATOR_QTDE : 1;
    }

    query = 'SELECT SUM(COALESCE(PS.ESTOQUE * IF(PS.FATOR_QTDE > 0, PS.FATOR_QTDE, 1), 0)) AS ESTOQUE, PS.FATOR_QTDE ' +
        ' FROM ' + bancoEmpresa.prefixo() + '_principal.prod_setor PS ' +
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
        ' FROM ' + bancoEmpresa.prefixo() + '_principal.pro_lote AS PL ' +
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

    query += 'SELECT SUM(If(PC.QTDE_SEPARADA > (PC.QUANTIDADE - PC.QTDE_MOV), PC.QTDE_SEPARADA, (PC.QUANTIDADE - PC.QTDE_MOV)) * IF(PC.FATOR_QTDE > 0, PC.FATOR_QTDE, 1)) AS TOTAL ' +
        ' FROM ' + bancoEmpresa.prefixo() + '_principal.cad_comp AS CC ' +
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
        ' Select Sum((If(PO.QTDE_SEPARADA > (PO.QUANTIDADE - PO.QTDE_MOV), PO.QTDE_SEPARADA, (PO.QUANTIDADE - PO.QTDE_MOV)) * IF(PO.FATOR_QTDE > 0, PO.FATOR_QTDE, 1)) * If(CO.TIPO = "5", -1, 1)) As TOTAL ' +
        ' From ' + bancoEmpresa.prefixo() + '_principal.cad_orca As CO ' +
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
        ' Select Sum((If(PO.QTDE_SEPARADA > (PO.QUANTIDADE - PO.QTDE_MOV), PO.QTDE_SEPARADA, (PO.QUANTIDADE - PO.QTDE_MOV)) * IF(PO.FATOR_QTDE > 0, PO.FATOR_QTDE, 1)) * If(CO.TIPO = "5", -1, 1)) As TOTAL ' +
        ' From ' + bancoEmpresa.prefixo() + '_principal.cad_orca As CO ' +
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

    query += 'Select Sum((If(PO.QTDE_SEPARADA > (PO.QUANTIDADE - PO.QTDE_MOV), PO.QTDE_SEPARADA, (PO.QUANTIDADE - PO.QTDE_MOV)) * IF(PO.FATOR_QTDE > 0, PO.FATOR_QTDE, 1)) * If(CO.TIPO = "5", -1, 1)) As TOTAL ' +
        ' From ' + bancoEmpresa.prefixo() + '_principal.cad_orca As CO ' +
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
        ' From ' + bancoEmpresa.prefixo() + '_principal.prod_movint As PM ' +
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
        ' From ' + bancoEmpresa.prefixo() + '_principal.prod_movint As PM ' +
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
        ' From ' + bancoEmpresa.prefixo() + '_producao.ajuste_empenho As PP                               ' +
        ' left join ' + bancoEmpresa.prefixo() + '_producao.producoes b on (b.codigo = PP.producao)       ' +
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
        ' From ' + bancoEmpresa.prefixo() + '_principal.comp_lote As CL ' +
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

    query += 'Select Sum((CL.QUANTIDADE / (PO.QUANTIDADE * IF(PO.FATOR_QTDE > 0, PO.FATOR_QTDE, 1))) * (if(PO.QTDE_SEPARADA > (PO.QUANTIDADE - PO.QTDE_MOV), PO.QTDE_SEPARADA, (PO.QUANTIDADE - PO.QTDE_MOV)) * IF(PO.FATOR_QTDE > 0, PO.FATOR_QTDE, 1))) As TOTAL ' +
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