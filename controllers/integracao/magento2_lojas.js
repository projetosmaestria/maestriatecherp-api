const { QueryTypes } = require('sequelize');
const db_principal = require('../../databases/sq_principal');
const Empresa = require('../../models/parametro/empresa');
const helper = require('../../utils/helper.util');
const auditoria = require('../../utils/auditoria');
const bancoEmpresa = require('../../utils/banco_empresa');
const filiais = require('../../utils/filiais_usuario');
const configuracao = require('../../services/integracao/magento2/configuracao');

/*
 * Magento 2 — cadastro das lojas (sites) e vendedor de cada loja, na tela da integração (docs/integracao_magento2/).
 *
 * Lojas: tabela do desktop ${DB_PREFIX}_principal.loja_magento2, compartilhada pelas empresas. LOJA_MAGENTO2_ID é o id do
 * site (website) na loja; produto, grade e serviço padronizado escolhem em quais sites aparecem (*_magento2_lojas, com
 * exclusão em cascata: por isso a loja em uso não é excluída, e o caminho é inativar).
 * Vendedores: vendedores_sax_magento2, por integração: nome ou código da loja (store) do pedido → colaborador.
 *
 *   GET    /integracao/magento2/lojas                    490.01 / 1014.01 / 315.01
 *   POST   /integracao/magento2/lojas                    490.02 / 1014.03 / 315.03
 *   PUT    /integracao/magento2/lojas/:id                490.03 / 1014.03 / 315.03
 *   DELETE /integracao/magento2/lojas/:id                490.04 / 1014.03 / 315.03
 *   GET    /integracao/magento2/empresa/:id/vendedores   1014.01 / 315.01
 *   PUT    /integracao/magento2/empresa/:id/vendedores   1014.03 / 315.03 (lista inteira)
 *
 * A 490 (Lojas Magento 2) existe no desktop sem lugar na árvore de permissões: a mensagem indica a 1014, que dá para liberar.
 */

const PERMISSOES = {
    consultar_lojas: ['490.01', '1014.01', '315.01'],
    incluir_loja: ['490.02', '1014.03', '315.03'],
    alterar_loja: ['490.03', '1014.03', '315.03'],
    excluir_loja: ['490.04', '1014.03', '315.03'],
    consultar: ['1014.01', '315.01'],
    alterar: ['1014.03', '315.03'],
};
const CAMINHO_1014 = 'Cadastros &gt; Colaboradores &gt; Busque o Vendedor &gt; Coluna de Ações &gt; Permissões de Acesso &gt; Aba Venda e Faturamento &gt; Supervisor &gt; 1014 - Parâmetros das integrações';
const NAO_LIBERADA = 'Empresa não encontrada ou não liberada para você (Cadastros > Colaboradores > Liberação de filial).';
const LOG_LOJA = {
    tabela: 'loja_magento2', entidade: 'Loja Magento 2',
    rotulos: { codigo_loja: 'Código do site no Magento', descricao: 'Descrição', ativo: 'Ativa' },
};
const LOG_VENDEDOR = {
    tabela: 'vendedores_sax_magento2', entidade: 'Magento 2: vendedor da loja',
    rotulos: { loja: 'Loja', vendedor_id: 'Vendedor' },
};
// Tabelas que usam a loja: [tabela, singular, plural]
const USOS = [
    ['produto_magento2_lojas', 'PRODUTO_ID', 'produto', 'produtos'],
    ['grade_magento2_lojas', 'GRADE_ID', 'grade', 'grades'],
    ['padronizado_magento2_lojas', 'PADRONIZADO_ID', 'serviço padronizado', 'serviços padronizados'],
    ['integracao_magento2_lojas', 'INTEGRACAO_MAGENTO2_ID', 'empresa com a loja escolhida na integração', 'empresas com a loja escolhida na integração'],
];
const CODIGO_MAXIMO = 2147483647;

const P = () => bancoEmpresa.prefixo();
const T = (tabela, banco = 'principal') => `${P()}_${banco}.${tabela}`;
const texto = (v) => String(v ?? '').trim();
const consultar = (sql, replacements = {}, transaction) => db_principal.query(sql, { type: QueryTypes.SELECT, replacements, transaction });

async function temPermissao(req, tipo) {
    for (const codigo of PERMISSOES[tipo]) if (await helper.verificarPermissao(codigo, req.userId)) return true;
    return false;
}
function semPermissao(res, acao, tipo) {
    const consulta = tipo.startsWith('consultar');
    return res.status(403).json({
        message: `Você não tem permissão para ${acao}.<br><br><b>Solicite a um supervisor a liberação no caminho:</b><br><small>${CAMINHO_1014} &gt; Marcar ${consulta ? 'Consultar (1014.01)' : 'Alterar (1014.03)'}</small>`,
        permissao: consulta ? '1014.01' : '1014.03',
    });
}
const falha = (res, onde, erro, mensagem) => {
    console.error(`Erro em magento2_lojas.${onde}:`, erro.message);
    res.status(500).json({ message: mensagem });
};
const revise = (res, campos) => res.status(422).json({ message: `Revise os campos: ${campos.join('; ')}.`, campos });

// ------------------------------------------------------------------------------------------------- lojas

const paraLoja = (l) => ({ id: Number(l.id), codigo_loja: Number(l.codigo_loja), descricao: texto(l.descricao), ativo: l.ativo === 'N' ? 'N' : 'S' });
const paraLogLoja = (l) => ({ codigo_loja: l.codigo_loja, descricao: l.descricao, ativo: l.ativo });

async function lerLoja(id, transaction) {
    if (!/^\d{1,10}$/.test(String(id))) return null;
    const [l] = await consultar(`SELECT ID id, LOJA_MAGENTO2_ID codigo_loja, DESCRICAO descricao, ATIVO ativo FROM ${T('loja_magento2')} WHERE ID = :id${transaction ? ' FOR UPDATE' : ''}`, { id: Number(id) }, transaction);
    return l ? paraLoja(l) : null;
}

/** Quantos produtos, grades, serviços e empresas usam a loja: [{ tipo, quantidade, texto }]. */
async function usosDaLoja(id, transaction) {
    const usos = [];
    for (const [tabela, coluna, singular, plural] of USOS) {
        const [l] = await consultar(`SELECT COUNT(DISTINCT ${coluna}) qtd FROM ${T(tabela)} WHERE LOJA_MAGENTO2_ID = :id`, { id }, transaction);
        const quantidade = Number(l && l.qtd) || 0;
        if (quantidade) usos.push({ tipo: tabela, quantidade, texto: `${quantidade} ${quantidade === 1 ? singular : plural}` });
    }
    return usos;
}

/** Valida o corpo; devolve { dados, campos } (campos = lista dos problemas). */
async function validarLoja(b, id = 0) {
    const campos = [];
    const codigo = texto(b.codigo_loja);
    const dados = { codigo_loja: Number(codigo), descricao: texto(b.descricao), ativo: texto(b.ativo).toUpperCase() === 'N' ? 'N' : 'S' };
    if (!/^\d+$/.test(codigo) || dados.codigo_loja < 1 || dados.codigo_loja > CODIGO_MAXIMO) campos.push('Código do site no Magento: informe um número maior que zero');
    if (!dados.descricao) campos.push('Descrição: informe o nome da loja');
    else if (dados.descricao.length > 100) campos.push('Descrição: use até 100 caracteres');
    if (!campos.length) {
        const [outra] = await consultar(`SELECT ID id, DESCRICAO descricao FROM ${T('loja_magento2')} WHERE LOJA_MAGENTO2_ID = :codigo AND ID <> :id LIMIT 1`, { codigo: dados.codigo_loja, id: Number(id) });
        if (outra) campos.push(`Código do site no Magento: ${dados.codigo_loja} já é o da loja "${texto(outra.descricao)}"`);
    }
    return { dados, campos };
}

module.exports.listar = async function (req, res) {
    try {
        if (!await temPermissao(req, 'consultar_lojas')) return semPermissao(res, 'consultar as lojas do Magento 2', 'consultar_lojas');
        const lojas = (await consultar(`SELECT ID id, LOJA_MAGENTO2_ID codigo_loja, DESCRICAO descricao, ATIVO ativo FROM ${T('loja_magento2')} ORDER BY LOJA_MAGENTO2_ID, ID`)).map(paraLoja);
        const usos = new Map(lojas.map((l) => [l.id, []]));
        for (const [tabela, coluna, singular, plural] of USOS) {
            const linhas = await consultar(`SELECT LOJA_MAGENTO2_ID id, COUNT(DISTINCT ${coluna}) qtd FROM ${T(tabela)} GROUP BY LOJA_MAGENTO2_ID`);
            for (const l of linhas) if (usos.has(Number(l.id))) usos.get(Number(l.id)).push(`${l.qtd} ${Number(l.qtd) === 1 ? singular : plural}`);
        }
        res.json({ total: lojas.length, data: lojas.map((l) => ({ ...l, usos: usos.get(l.id) })) });
    } catch (erro) { falha(res, 'listar', erro, 'Erro ao consultar as lojas do Magento 2.'); }
};

module.exports.incluir = async function (req, res) {
    try {
        if (!await temPermissao(req, 'incluir_loja')) return semPermissao(res, 'incluir lojas do Magento 2', 'incluir_loja');
        const { dados, campos } = await validarLoja(req.body || {});
        if (campos.length) return revise(res, campos);
        const [id] = await db_principal.query(`INSERT INTO ${T('loja_magento2')} (LOJA_MAGENTO2_ID, DESCRICAO, ATIVO) VALUES (:codigo_loja, :descricao, :ativo)`, { type: QueryTypes.INSERT, replacements: dados });
        await auditoria.registrar(req, { ...LOG_LOJA, registroId: id, acao: 'I', antes: null, depois: paraLogLoja(dados), descricao: dados.descricao });
        res.status(201).json({ message: 'Loja cadastrada.', data: { id, ...dados, usos: [] } });
    } catch (erro) { falha(res, 'incluir', erro, 'Erro ao cadastrar a loja do Magento 2.'); }
};

module.exports.alterar = async function (req, res) {
    try {
        if (!await temPermissao(req, 'alterar_loja')) return semPermissao(res, 'alterar lojas do Magento 2', 'alterar_loja');
        const antes = await lerLoja(req.params.id);
        if (!antes) return res.status(404).json({ message: 'Loja não encontrada.' });
        const { dados, campos } = await validarLoja({ ...antes, ...(req.body || {}) }, antes.id);
        if (campos.length) return revise(res, campos);
        await db_principal.query(`UPDATE ${T('loja_magento2')} SET LOJA_MAGENTO2_ID = :codigo_loja, DESCRICAO = :descricao, ATIVO = :ativo WHERE ID = :id`, { type: QueryTypes.UPDATE, replacements: { ...dados, id: antes.id } });
        await auditoria.registrar(req, { ...LOG_LOJA, registroId: antes.id, acao: 'A', antes: paraLogLoja(antes), depois: paraLogLoja(dados), descricao: dados.descricao });
        res.json({ message: 'Loja alterada.', data: { id: antes.id, ...dados } });
    } catch (erro) { falha(res, 'alterar', erro, 'Erro ao alterar a loja do Magento 2.'); }
};

module.exports.excluir = async function (req, res) {
    try {
        if (!await temPermissao(req, 'excluir_loja')) return semPermissao(res, 'excluir lojas do Magento 2', 'excluir_loja');
        // Conferência e exclusão na mesma transação: a chave estrangeira apagaria os vínculos em cascata
        const r = await db_principal.transaction(async (t) => {
            const loja = await lerLoja(req.params.id, t);
            if (!loja) return { status: 404, corpo: { message: 'Loja não encontrada.' } };
            const usos = await usosDaLoja(loja.id, t);
            if (usos.length) {
                return { status: 409, corpo: { message: `A loja "${loja.descricao}" está em uso e não pode ser excluída: ${usos.map((u) => u.texto).join(', ')}. Se ela não é mais usada, inative-a.`, usos } };
            }
            await db_principal.query(`DELETE FROM ${T('loja_magento2')} WHERE ID = :id`, { type: QueryTypes.DELETE, replacements: { id: loja.id }, transaction: t });
            return { status: 200, corpo: { message: 'Loja excluída.' }, loja };
        });
        if (r.loja) await auditoria.registrar(req, { ...LOG_LOJA, registroId: r.loja.id, acao: 'E', antes: paraLogLoja(r.loja), depois: null, descricao: r.loja.descricao });
        res.status(r.status).json(r.corpo);
    } catch (erro) { falha(res, 'excluir', erro, 'Erro ao excluir a loja do Magento 2.'); }
};

// --------------------------------------------------------------------------------------------- vendedores

async function empresaExiste(id, req) {
    if (!/^\d+$/.test(String(id)) || !(await filiais.liberada(req, Number(id)))) return false;
    return !!(await Empresa.findOne({ where: { codigo: Number(id) }, attributes: ['codigo'] }));
}

async function lerVendedores(integracaoId, transaction) {
    const linhas = await consultar(`SELECT v.ID id, TRIM(v.MAGENTO2_ID) loja, v.USUARIO_ID vendedor_id, COALESCE(NULLIF(TRIM(c.NOME), ''), c.APELIDO) vendedor_nome,
            c.CODIGO existe, IFNULL(c.ATIVO, 'S') ativo
        FROM ${T('vendedores_sax_magento2')} v LEFT JOIN ${T('cad_vend', 'publico')} c ON c.CODIGO = v.USUARIO_ID
        WHERE v.INTEGRACAO_MAGENTO2_ID = :id ORDER BY v.ID`, { id: Number(integracaoId) }, transaction);
    return linhas.map((l) => ({
        id: Number(l.id), loja: texto(l.loja), vendedor_id: Number(l.vendedor_id) || null,
        vendedor_nome: l.existe ? texto(l.vendedor_nome) : '', vendedor_ativo: l.existe && l.ativo !== 'N' ? 'S' : 'N',
    }));
}

/** Lojas vistas nos últimos pedidos lidos (nome e código), para sugerir na tela. */
async function lojasDosPedidos(empresaId) {
    const linhas = await consultar(`SELECT RESUMO resumo FROM ${T('pedido_magento2')} WHERE EMPRESA_ID = :empresa AND RESUMO IS NOT NULL ORDER BY ID DESC LIMIT 200`, { empresa: Number(empresaId) }).catch(() => []);
    const vistas = new Map();
    for (const l of linhas) {
        try {
            const r = JSON.parse(l.resumo);
            const nome = texto(r.loja);
            if (nome && !vistas.has(nome.toLowerCase())) vistas.set(nome.toLowerCase(), { loja: nome, codigo: Number(r.store_id) || null });
        } catch (e) { /* resumo antigo ou cortado: só não entra na sugestão */ }
    }
    return [...vistas.values()].slice(0, 50);
}

module.exports.vendedores = async function (req, res) {
    try {
        if (!await temPermissao(req, 'consultar')) return semPermissao(res, 'consultar a integração Magento 2', 'consultar');
        const empresaId = req.params.id;
        if (!await empresaExiste(empresaId, req)) return res.status(404).json({ message: NAO_LIBERADA });
        const linha = await configuracao.linha(empresaId);
        res.json({ empresa_id: Number(empresaId), data: linha ? await lerVendedores(linha.ID) : [], lojas_dos_pedidos: await lojasDosPedidos(empresaId) });
    } catch (erro) { falha(res, 'vendedores', erro, 'Erro ao consultar os vendedores das lojas do Magento 2.'); }
};

module.exports.salvarVendedores = async function (req, res) {
    try {
        if (!await temPermissao(req, 'alterar')) return semPermissao(res, 'alterar a integração Magento 2', 'alterar');
        const empresaId = req.params.id;
        if (!await empresaExiste(empresaId, req)) return res.status(404).json({ message: NAO_LIBERADA });
        const entrada = req.body && Array.isArray(req.body.vendedores) ? req.body.vendedores : null;
        if (!entrada) return revise(res, ['Envie a lista de vendedores (vendedores: [...])']);
        const linha = await configuracao.linha(empresaId);
        if (!linha) return revise(res, ['Grave a conexão da integração antes dos vendedores das lojas']);

        const itens = entrada.map((v, i) => ({ linha: i + 1, loja: texto(v && v.loja), vendedor_id: Number(v && v.vendedor_id) || 0 }));
        const antes = await lerVendedores(linha.ID);
        const codigos = [...new Set(itens.map((i) => i.vendedor_id).filter((c) => Number.isInteger(c) && c > 0))];
        const cadastro = new Map((codigos.length ? await consultar(`SELECT CODIGO codigo, IFNULL(ATIVO, 'S') ativo FROM ${T('cad_vend', 'publico')} WHERE CODIGO IN (:codigos)`, { codigos }) : [])
            .map((c) => [Number(c.codigo), c.ativo]));
        const problemas = [];
        const vistos = new Map();
        for (const it of itens) {
            const nome = it.loja || `Linha ${it.linha}`;
            const chave = it.loja.toLowerCase();
            if (!it.loja) problemas.push(`Linha ${it.linha}: informe a loja`);
            else if (it.loja.length > 100) problemas.push(`Linha ${it.linha}: o nome da loja tem mais de 100 caracteres`);
            else if (vistos.has(chave)) problemas.push(`${nome}: loja repetida (linhas ${vistos.get(chave)} e ${it.linha})`);
            else vistos.set(chave, it.linha);
            const mantido = antes.some((a) => a.loja.toLowerCase() === chave && a.vendedor_id === it.vendedor_id);
            if (!it.vendedor_id) problemas.push(`${nome}: escolha o vendedor`);
            else if (!cadastro.has(it.vendedor_id)) problemas.push(`${nome}: o vendedor ${it.vendedor_id} não existe`);
            else if (cadastro.get(it.vendedor_id) === 'N' && !mantido) problemas.push(`${nome}: o vendedor ${it.vendedor_id} está inativo`);
        }
        if (problemas.length) return revise(res, problemas);

        const logs = [];
        await db_principal.transaction(async (t) => {
            const restantes = await lerVendedores(linha.ID, t);
            for (const it of itens) {
                const novo = { loja: it.loja, vendedor_id: it.vendedor_id };
                const i = restantes.findIndex((a) => a.loja.toLowerCase() === it.loja.toLowerCase());
                if (i >= 0) {
                    const [atual] = restantes.splice(i, 1);
                    if (atual.loja === it.loja && atual.vendedor_id === it.vendedor_id) continue;
                    await db_principal.query(`UPDATE ${T('vendedores_sax_magento2')} SET USUARIO_ID = :vendedor_id, MAGENTO2_ID = :loja WHERE ID = :id`, { type: QueryTypes.UPDATE, transaction: t, replacements: { ...novo, id: atual.id } });
                    logs.push({ registroId: atual.id, acao: 'A', antes: { loja: atual.loja, vendedor_id: atual.vendedor_id }, depois: novo });
                } else {
                    const [id] = await db_principal.query(`INSERT INTO ${T('vendedores_sax_magento2')} (USUARIO_ID, MAGENTO2_ID, INTEGRACAO_MAGENTO2_ID) VALUES (:vendedor_id, :loja, :integracao)`,
                        { type: QueryTypes.INSERT, transaction: t, replacements: { ...novo, integracao: linha.ID } });
                    logs.push({ registroId: id, acao: 'I', antes: null, depois: novo });
                }
            }
            for (const a of restantes) {
                await db_principal.query(`DELETE FROM ${T('vendedores_sax_magento2')} WHERE ID = :id`, { type: QueryTypes.DELETE, transaction: t, replacements: { id: a.id } });
                logs.push({ registroId: a.id, acao: 'E', antes: { loja: a.loja, vendedor_id: a.vendedor_id }, depois: null });
            }
        });
        for (const l of logs) await auditoria.registrar(req, { ...LOG_VENDEDOR, ...l, descricao: `empresa ${empresaId}: ${(l.depois || l.antes).loja}` });
        res.json({ message: 'Vendedores das lojas salvos.', data: await lerVendedores(linha.ID), alteracoes: logs.length });
    } catch (erro) { falha(res, 'salvarVendedores', erro, 'Erro ao salvar os vendedores das lojas do Magento 2.'); }
};

module.exports.PERMISSOES = PERMISSOES;
