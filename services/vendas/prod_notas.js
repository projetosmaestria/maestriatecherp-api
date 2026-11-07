const { QueryTypes } = require('sequelize');
const db_principal = require('../../databases/sq_principal');
const Prod_notas = require('../../models/vendas/prod_notas');
const bancoEmpresa = require('../../utils/banco_empresa');
const estoque = require('../estoque/movimento');
const unidadesEstoque = require('../estoque/unidades');
const rastreabilidade = require('../financeiro/rastreabilidade_nfe');

/*
 * POST /prod_notas: inclui um item (mvto_produtos tipo F) num faturamento já gravado, pela rotina única de estoque
 * (services/estoque/movimento.js): ENT_SAI da transação da nota ('X' quando a transação não movimenta o tipo do
 * produto), setor do item ou o da transação, fator da unidade do item, trava, saldo negativo, log e integrações.
 * O estoque segue só a transação; cad_prod.MOV_SALDO vale só para o MOV_SALDO do movimento (saldo do cliente).
 * Lotes/séries: `lotes` no corpo (obrigatório para produto que controla lote em transação que movimenta o tipo).
 * Movimentos de outras origens (lote de montagem, produção...) não entram por aqui: cada tela tem a sua rota.
 */

const P = () => bancoEmpresa.prefixo();
const numero = (v) => {
    const n = typeof v === 'number' ? v : parseFloat(String(v ?? '').replace(',', '.'));
    return Number.isFinite(n) ? n : NaN;
};
const consultar = (sql, replacements) => db_principal.query(sql, { type: QueryTypes.SELECT, replacements });

module.exports.create = async function (prod_nota, { req } = {}) {
    const erros = [];
    const chave = Number(prod_nota.chave_mvto) || 0;
    const produto = Number(prod_nota.produto_id) || 0;
    const quantidade = numero(prod_nota.quantidade);
    const tipo = String(prod_nota.tipo || 'F').toUpperCase();
    if (tipo !== 'F') erros.push(`Esta rota só inclui itens de faturamento (tipo F); o tipo ${tipo} é gravado pela tela de origem.`);
    if (!chave) erros.push('Informe o faturamento (chave_mvto).');
    if (!produto) erros.push('Informe o produto.');
    if (!(quantidade > 0)) erros.push('A quantidade deve ser maior que zero.');
    if (erros.length) throw new estoque.ErroEstoque(422, erros.join(' '), erros);

    const [nota] = await consultar(`SELECT n.CODIGO, n.FILIAL, n.TRANSACAO, n.CLI_FOR, n.CODIGO_CLI_FOR FROM ${P()}_principal.cad_nf n WHERE n.CODIGO = :chave`, { chave });
    if (!nota) throw new estoque.ErroEstoque(422, `Faturamento ${chave} não encontrado.`);
    const [transacao] = await consultar(`SELECT ENT_SAI, MOV_ESTOQUE, MOV_SALDO, SETOR, TIPO, DECIMAL_PROD_QTDE FROM ${P()}_principal.transacoes
        WHERE CODIGO = :t ORDER BY (FILIAL = :f) DESC LIMIT 1`, { t: prod_nota.transacao || nota.TRANSACAO, f: nota.FILIAL });
    if (!transacao) throw new estoque.ErroEstoque(422, 'A transação do faturamento não foi encontrada.');
    const [prod] = await consultar(`SELECT CODIGO, TIPO, MOV_SALDO, CUSTO_MEDIO, ULT_CUSTO, INDEXADO FROM ${P()}_publico.cad_prod WHERE CODIGO = :produto`, { produto });
    if (!prod) throw new estoque.ErroEstoque(422, `Produto ${produto} não encontrado.`);

    let entSai = transacao.ENT_SAI;
    if (String(transacao.MOV_ESTOQUE || '').split('')[prod.TIPO] === 'N') entSai = 'X';
    const movSaldo = transacao.MOV_SALDO !== 'N' && prod.MOV_SALDO === 'S' ? 'S' : 'N';
    const setor = Number(prod_nota.setor) || Number(transacao.SETOR) || 0;

    // Unidade: por código, pela sigla entre as unidades do produto ou, sem unidades, fator 1
    const unidades = await consultar(`SELECT CODIGO, ITEM, TRIM(SIGLA) SIGLA, FATOR_QTDE, FATOR_VAL, FRACIONAVEL FROM ${P()}_publico.unid_prod
        WHERE PRODUTO = :produto ORDER BY (PADR_SAI = 'S') DESC, ITEM`, { produto });
    const sigla = String(prod_nota.unidade || '').trim();
    const u = Number(prod_nota.unidade_id)
        ? unidades.find((x) => Number(x.CODIGO) === Number(prod_nota.unidade_id))
        : unidades.find((x) => String(x.SIGLA).toUpperCase() === sigla.toUpperCase()) || (!sigla ? unidades[0] : null);
    if (!u && unidades.length) {
        throw new estoque.ErroEstoque(422, `A unidade "${sigla}" não é uma unidade do produto ${produto} (unidades: ${unidades.map((x) => x.SIGLA).join(', ')}).`);
    }
    const fator = u ? Number(u.FATOR_QTDE) || 1 : 1;

    // Casas decimais da quantidade (transação; sem ela, a empresa da nota) e unidade fracionável, como a nota do desktop
    const [empresa] = await consultar(`SELECT DECIMAL_PROD_QTDE, DECIMAL_PROD_QTDE_VENDAS, DECIMAL_PROD_QTDE_COMPRAS FROM ${P()}_principal.empresas WHERE FILIAL = :f`, { f: nota.FILIAL }).catch(() => []);
    const casasQtde = unidadesEstoque.casasQuantidade({ transacao, empresa });
    const problema = u && unidadesEstoque.conferirQuantidade({ quantidade, unidade: u, casas: casasQtde });
    if (problema) throw new estoque.ErroEstoque(422, problema, [problema]);
    let indice = 1;
    if (String(prod.INDEXADO || '').toUpperCase() === 'S') {
        const [par] = await consultar(`SELECT INDICE FROM ${P()}_principal.parametros LIMIT 1`, {}).catch(() => []);
        indice = Number(par && par.INDICE) || 1;
    }
    const custo = unidadesEstoque.custoDoMovimento(prod, { indice });

    const [ultimo] = await consultar(`SELECT COALESCE(MAX(ITEM), 0) item FROM ${P()}_principal.mvto_produtos WHERE CHAVE_MVTO = :chave AND TIPO = 'F'`, { chave });
    const item = Number(prod_nota.item) || Number(ultimo.item) + 1;
    const unitario = numero(prod_nota.valor_unitario) || 0;
    const agora = new Date();
    const p2 = (n) => String(n).padStart(2, '0');

    const r = await db_principal.transaction(async (transaction) => {
        const mov = await estoque.movimentar({
            chave, item, tipo: 'F', entSai, produto, setor, quantidade, fatorQtde: fator, fatorVal: u ? Number(u.FATOR_VAL) || 1 : 1,
            unidade: u ? u.SIGLA : (sigla || 'UN'), itemUnid: u ? Number(u.ITEM) || 0 : 0, valor: unitario / fator, movSaldo,
            casasQtde, custoMedio: custo.custoMedio, ultCusto: custo.ultCusto,
            dia: prod_nota.data_mvto || `${agora.getFullYear()}-${p2(agora.getMonth() + 1)}-${p2(agora.getDate())}`, hora: prod_nota.hora_mvto,
            colunas: {
                CFOP: String(prod_nota.cfop || '').trim() || '1.102', VALOR_DESCONTO: numero(prod_nota.valor_desconto) || 0,
                TOTAL: Number.isFinite(numero(prod_nota.total)) ? numero(prod_nota.total) : quantidade * unitario,
            },
            documento: { tipo: 'NOTA', chave, item },
            // Lotes/séries do item ([{ lote_serie_id | lote, serie, validade, fabricacao, quantidade }]): exigidos, validados e
            // gravados pela rotina (services/estoque/lotes.js); o fornecedor da nota vai para o lote novo
            ...(Array.isArray(prod_nota.lotes) ? { lotes: prod_nota.lotes } : {}),
            fornecedor: String(nota.CLI_FOR || '').toUpperCase() === 'F' ? Number(nota.CODIGO_CLI_FOR) || 0 : 0,
        }, { transaction, req, filial: nota.FILIAL });
        // Rastro da NF-e a partir do lote do item de saída (parametros.INFORMAR_RASTREABILIDADE_VENDAS = 'S')
        const rastro = await rastreabilidade.gravarDoItem({ nota: chave, item, entSai, quantidade, lotes: mov.lotes, rotulo: `O item ${item} (produto ${produto})` }, { transaction });
        return { ...mov, avisos: [...(mov.avisos || []), ...(rastro.aviso ? [rastro.aviso] : [])] };
    });

    const detalhe = await this.details({ codigo: r.codigo });
    return detalhe && r.avisos.length ? { ...detalhe, avisos: r.avisos } : detalhe;
}

module.exports.details = async function (params) {
    let prod_notas = await Prod_notas.findOne({ where: { codigo: params.codigo } });
    if (prod_notas != null) prod_notas = prod_notas.dataValues;
    return prod_notas;
}
