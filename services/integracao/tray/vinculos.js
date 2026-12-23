const { QueryTypes } = require('sequelize');

/*
 * Tray — vínculo do produto, da grade e do kit (padronizado) com a loja, por empresa (tela do desktop "Produto Tray",
 * uFrmProdutoTrayFilial.pas). Na web: Produtos, Grades e Padronizados > Mais ações > Tray.
 *
 * Tabelas do desktop (publico), uma dupla para cada tipo:
 *   <produto|grade|padronizado>_tray_filial  uma linha por registro e empresa: INTEGRAR_TRAY, TRAY_ATIVO, TIPO_IDENTIFICADOR,
 *                                            CODIGO_AGRUPADOR_TRAY_ID (produto pai da variação), SALDO_DISPONIVEL_TRAY +
 *                                            VALOR_SALDO_FIXO_TRAY, MARGEM_SEGURANCA, INTEGRADO e TRAY_ID (o primeiro código)
 *   <...>_tray_ids                           códigos na loja (inteiros), vários por empresa
 *
 * Diferenças conscientes em relação ao desktop:
 *   - grava só as empresas enviadas, numa transação;
 *   - código novo já usado por outro registro na mesma empresa é recusado (422): o pedido acharia dois registros para o
 *     mesmo item. Repetições antigas não impedem de gravar o resto (o pedido espera na lista com o motivo);
 *   - ao tirar todos os códigos, INTEGRADO volta a N: o próximo envio do cadastro cria o anúncio de novo.
 */

const TIPOS = {
    produto: { nome: 'produto', tabela: 'produto_tray', coluna: 'PRODUTO_ID', origem: 'cad_prod', tabelaLog: 'cad_prod', entidade: 'Produto' },
    grade: { nome: 'grade', tabela: 'grade_tray', coluna: 'GRADE_ID', origem: 'grades', tabelaLog: 'grades', entidade: 'Grade de produtos' },
    padronizado: { nome: 'kit', tabela: 'padronizado_tray', coluna: 'PADRONIZADO_ID', origem: 'cad_padr', tabelaLog: 'cad_padr', entidade: 'Padronizado' },
};
const ARTIGO = { produto: 'o produto', grade: 'a grade', padronizado: 'o kit' };
const IDENTIFICADORES = { produto: ['TRAY_ID', 'SKU', 'REFERENCIA', 'VARIACAO_ID'], grade: ['TRAY_ID', 'SKU', 'REFERENCIA', 'VARIACAO_ID'], padronizado: ['TRAY_ID', 'REFERENCIA', 'VARIACAO_ID'] };
const NOMES_IDENTIFICADOR = { TRAY_ID: 'Código do produto', SKU: 'SKU', REFERENCIA: 'Referência', VARIACAO_ID: 'Código da variação' };
const MAX_CODIGO = 2147483647;
const MAX_CODIGOS = 50;
const MAX_VALOR = 99999999;

const db = () => require('../../../databases/sq_principal');
const B = (nome) => require('../../../utils/banco_empresa').banco(nome);
const consultar = (sql, replacements = {}, transaction = null) => db().query(sql, { type: QueryTypes.SELECT, replacements, transaction });
const executar = (sql, replacements = {}, transaction = null) => db().query(sql, { replacements, transaction });
const texto = (v) => String(v ?? '').trim();
/** Códigos com a mesma numeração na loja: o produto (e SKU), a referência ou a variação. */
const numeracao = (tipo) => (['TRAY_ID', 'SKU'].includes(tipo) ? ['TRAY_ID', 'SKU'] : [tipo]);

/** Registro do SAX: { codigo, descricao, ativo, grade } ou null. */
async function registro(tipo, id, transaction = null) {
    const t = TIPOS[tipo];
    const extra = tipo === 'produto' ? ', IFNULL(GRADE, 0) AS grade' : '';
    const [r] = await consultar(`SELECT CODIGO AS codigo, TRIM(DESCRICAO) AS descricao, IFNULL(ATIVO, 'S') AS ativo${extra} FROM ${B('publico')}.${t.origem} WHERE CODIGO = :id`, { id: Number(id) }, transaction);
    return r || null;
}

/** Empresas com a integração (linha em integracao_tray): [{ empresa, nome, ativo, processado_por }]. */
async function empresasDaIntegracao(transaction = null) {
    const linhas = await consultar(`SELECT i.EMPRESA_ID AS empresa, MAX(i.ATIVO = 'S') AS ativo, MAX(IFNULL(i.PROCESSADO_POR, '') = 'WEB') AS web,
            COALESCE(NULLIF(TRIM(MAX(e.NOME_FANTASIA)), ''), TRIM(MAX(e.RAZAO_SOCIAL)), CONCAT('Empresa ', i.EMPRESA_ID)) AS nome
          FROM ${B('principal')}.integracao_tray i LEFT JOIN ${B('principal')}.empresas e ON e.FILIAL = i.EMPRESA_ID
         GROUP BY i.EMPRESA_ID ORDER BY i.EMPRESA_ID`, {}, transaction);
    return linhas.map((l) => ({ empresa: Number(l.empresa), nome: l.nome, ativo: Number(l.ativo) === 1, processado_por: Number(l.web) === 1 ? 'WEB' : 'DESKTOP' }));
}

const vazio = () => ({ integrar: 'N', ativo: 'N', tipo_identificador: 'TRAY_ID', agrupador: '', saldo: 'CALCULADO', valor_fixo: 0, margem: 0, codigos: [] });

/** Vínculos de um registro nas empresas pedidas: Map(empresa → { integrar, ativo, tipo_identificador, agrupador, saldo, valor_fixo, margem, codigos }). */
async function vinculos(tipo, id, empresas, transaction = null) {
    const t = TIPOS[tipo];
    const mapa = new Map(empresas.map((e) => [Number(e), vazio()]));
    if (!empresas.length) return mapa;
    const repl = { id: Number(id), empresas };
    for (const f of await consultar(`SELECT EMPRESA_ID AS empresa, INTEGRAR_TRAY AS integrar, IFNULL(TRAY_ATIVO, 'N') AS ativo, TIPO_IDENTIFICADOR AS tipo, CODIGO_AGRUPADOR_TRAY_ID AS agrupador,
            SALDO_DISPONIVEL_TRAY AS saldo, VALOR_SALDO_FIXO_TRAY AS fixo, MARGEM_SEGURANCA AS margem FROM ${B('publico')}.${t.tabela}_filial WHERE ${t.coluna} = :id AND EMPRESA_ID IN (:empresas) ORDER BY ID`, repl, transaction)) {
        Object.assign(mapa.get(Number(f.empresa)) || {}, {
            integrar: f.integrar === 'S' ? 'S' : 'N', ativo: f.ativo === 'S' ? 'S' : 'N', tipo_identificador: f.tipo || 'TRAY_ID', agrupador: texto(f.agrupador),
            saldo: f.saldo === 'FIXO' ? 'FIXO' : 'CALCULADO', valor_fixo: Number(f.fixo) || 0, margem: Number(f.margem) || 0,
        });
    }
    for (const l of await consultar(`SELECT EMPRESA_ID AS empresa, TRAY_ID AS codigo FROM ${B('publico')}.${t.tabela}_ids WHERE ${t.coluna} = :id AND EMPRESA_ID IN (:empresas) AND TRAY_ID > 0 ORDER BY ID`, repl, transaction)) {
        const v = mapa.get(Number(l.empresa));
        if (v && !v.codigos.includes(String(l.codigo))) v.codigos.push(String(l.codigo));
    }
    return mapa;
}

const numero = (v) => (texto(v) === '' ? 0 : Number(texto(v).replace(',', '.')));

/** Valida o corpo do PUT (puro). Devolve { empresas: [{ empresa, integrar, ativo, tipo_identificador, ... }], erros }. */
function validar(corpo, empresasPermitidas, tipo = 'produto') {
    const erros = [];
    const lista = Array.isArray(corpo && corpo.empresas) ? corpo.empresas : null;
    if (!lista || !lista.length) return { empresas: [], erros: ['Informe as empresas (empresas: [{ empresa_id, integrar, ativo, codigos }]).'] };
    const vistas = new Set();
    const empresas = [];
    for (const e of lista) {
        const empresa = Number(e && (e.empresa_id ?? e.empresa));
        if (!Number.isInteger(empresa) || empresa <= 0) { erros.push('Empresa inválida na lista.'); continue; }
        if (vistas.has(empresa)) { erros.push(`Empresa ${empresa}: repetida na lista.`); continue; }
        vistas.add(empresa);
        if (!empresasPermitidas.includes(empresa)) { erros.push(`Empresa ${empresa}: sem a integração Tray ou não liberada para você.`); continue; }
        const integrar = texto(e.integrar).toUpperCase();
        if (!['S', 'N'].includes(integrar)) erros.push(`Empresa ${empresa}: informe se integra (S ou N).`);
        const ativo = texto(e.ativo).toUpperCase() || 'N';
        if (!['S', 'N'].includes(ativo)) erros.push(`Empresa ${empresa}: informe se fica disponível na loja (S ou N).`);
        const identificador = texto(e.tipo_identificador).toUpperCase() || 'TRAY_ID';
        if (!IDENTIFICADORES[tipo].includes(identificador)) erros.push(`Empresa ${empresa}: tipo de identificador inválido (${IDENTIFICADORES[tipo].join(', ')}).`);
        const agrupador = texto(e.agrupador);
        if (agrupador && !(/^\d{1,10}$/.test(agrupador) && Number(agrupador) > 0)) erros.push(`Empresa ${empresa}: o código do produto pai deve ser um número.`);
        const saldo = texto(e.saldo).toUpperCase() || 'CALCULADO';
        if (!['CALCULADO', 'FIXO'].includes(saldo)) erros.push(`Empresa ${empresa}: saldo inválido (CALCULADO ou FIXO).`);
        const valorFixo = numero(e.valor_fixo);
        const margem = numero(e.margem);
        if (!(valorFixo >= 0 && valorFixo <= MAX_VALOR)) erros.push(`Empresa ${empresa}: saldo fixo inválido.`);
        if (!(margem >= 0 && margem <= MAX_VALOR)) erros.push(`Empresa ${empresa}: margem de segurança inválida.`);
        const codigos = [];
        if (e.codigos !== undefined && !Array.isArray(e.codigos)) erros.push(`Empresa ${empresa}: os códigos da loja devem vir numa lista.`);
        for (const c of Array.isArray(e.codigos) ? e.codigos : []) {
            const cod = texto(c);
            if (!cod) { erros.push(`Empresa ${empresa}: código da loja vazio.`); continue; }
            if (!/^\d{1,10}$/.test(cod) || !(Number(cod) > 0) || Number(cod) > MAX_CODIGO) { erros.push(`Empresa ${empresa}: o código ${cod.slice(0, 30)} é inválido (só números, até ${MAX_CODIGO}).`); continue; }
            const limpo = String(Number(cod));
            if (codigos.includes(limpo)) { erros.push(`Empresa ${empresa}: o código ${limpo} está repetido na lista.`); continue; }
            codigos.push(limpo);
        }
        if (codigos.length > MAX_CODIGOS) erros.push(`Empresa ${empresa}: no máximo ${MAX_CODIGOS} códigos.`);
        empresas.push({ empresa, integrar, ativo, tipo_identificador: identificador, agrupador, saldo, valor_fixo: valorFixo, margem, codigos });
    }
    return { empresas, erros };
}

/**
 * Códigos novos já usados por OUTRO registro na mesma empresa: [{ empresa, codigo, tipo, registro, descricao }]. A grade só
 * disputa com grades; o produto e o kit disputam entre si (os dois recebem os itens dos pedidos).
 */
async function codigosEmUso(tipo, id, empresas, antes = new Map(), transaction = null) {
    const usados = [];
    for (const e of empresas) {
        const a = antes.get(e.empresa);
        const mesma = a && numeracao(a.tipo_identificador).includes(e.tipo_identificador);
        const novos = e.codigos.filter((c) => !(mesma && a.codigos.includes(c)));
        if (!novos.length) continue;
        for (const outro of tipo === 'grade' ? ['grade'] : ['produto', 'padronizado']) {
            const t = TIPOS[outro];
            const linhas = await consultar(`SELECT i.${t.coluna} AS registro, i.TRAY_ID AS codigo, TRIM(o.DESCRICAO) AS descricao
                  FROM ${B('publico')}.${t.tabela}_ids i JOIN ${B('publico')}.${t.origem} o ON o.CODIGO = i.${t.coluna}
                  LEFT JOIN ${B('publico')}.${t.tabela}_filial f ON f.${t.coluna} = i.${t.coluna} AND f.EMPRESA_ID = i.EMPRESA_ID
                 WHERE i.EMPRESA_ID = :empresa AND i.TRAY_ID IN (:codigos) AND IFNULL(f.TIPO_IDENTIFICADOR, 'TRAY_ID') IN (:tipos) ${outro === tipo ? `AND i.${t.coluna} <> :id` : ''}`,
            { empresa: e.empresa, codigos: novos.map(Number), id: Number(id), tipos: numeracao(e.tipo_identificador) }, transaction);
            linhas.forEach((l) => usados.push({ empresa: e.empresa, codigo: String(l.codigo), tipo: outro, registro: Number(l.registro), descricao: l.descricao || '' }));
        }
    }
    return usados;
}

/** Grava as empresas validadas, na transação recebida (troca a lista de códigos de cada empresa enviada). */
async function gravar(tipo, id, empresas, transaction) {
    const t = TIPOS[tipo];
    const filial = `${B('publico')}.${t.tabela}_filial`;
    const ids = `${B('publico')}.${t.tabela}_ids`;
    for (const e of empresas) {
        const repl = {
            id: Number(id), empresa: e.empresa, integrar: e.integrar, ativo: e.ativo, tipo: e.tipo_identificador, agrupador: e.agrupador || null, saldo: e.saldo, fixo: e.valor_fixo, margem: e.margem,
            primeiro: e.codigos.length ? Number(e.codigos[0]) : null, integrado: e.codigos.length ? 'S' : 'N',
        };
        const saem = (await consultar(`SELECT TRAY_ID AS c FROM ${ids} WHERE ${t.coluna} = :id AND EMPRESA_ID = :empresa AND TRAY_ID > 0`, repl, transaction)).map((l) => String(l.c)).filter((c) => !e.codigos.includes(c));
        await executar(`DELETE FROM ${ids} WHERE ${t.coluna} = :id AND EMPRESA_ID = :empresa`, repl, transaction);
        for (const c of e.codigos) await executar(`INSERT INTO ${ids} (${t.coluna}, TRAY_ID, EMPRESA_ID) VALUES (:id, :codigo, :empresa)`, { ...repl, codigo: Number(c) }, transaction);
        // Se o código voltar um dia, as fotos vão de novo
        if (saem.length) await executar(`DELETE FROM ${B('principal')}.tray_foto WHERE EMPRESA_ID = :empresa AND TRAY_ID IN (:saem)`, { empresa: e.empresa, saem: saem.map(Number) }, transaction);
        const sets = `INTEGRAR_TRAY = :integrar, TRAY_ATIVO = :ativo, TIPO_IDENTIFICADOR = :tipo, CODIGO_AGRUPADOR_TRAY_ID = :agrupador, SALDO_DISPONIVEL_TRAY = :saldo,
            VALOR_SALDO_FIXO_TRAY = :fixo, MARGEM_SEGURANCA = :margem, TRAY_ID = :primeiro, INTEGRADO = :integrado`;
        const [linha] = await consultar(`SELECT ID AS id FROM ${filial} WHERE ${t.coluna} = :id AND EMPRESA_ID = :empresa ORDER BY ID LIMIT 1 FOR UPDATE`, repl, transaction);
        if (linha) await executar(`UPDATE ${filial} SET ${sets} WHERE ${t.coluna} = :id AND EMPRESA_ID = :empresa`, repl, transaction);
        else await executar(`INSERT INTO ${filial} SET ${t.coluna} = :id, EMPRESA_ID = :empresa, ${sets}`, repl, transaction);
    }
}

async function produtosDaGrade(gradeId, transaction = null) {
    return (await consultar(`SELECT CODIGO AS c FROM ${B('publico')}.cad_prod WHERE GRADE = :g ORDER BY CODIGO`, { g: Number(gradeId) }, transaction)).map((l) => Number(l.c));
}

/** Leva o "integrar" e o "disponível" de cada empresa da grade às variações dela (os códigos ficam). Devolve quantas são. */
async function marcarProdutosDaGrade(gradeId, empresas, transaction) {
    const produtos = await produtosDaGrade(gradeId, transaction);
    if (!produtos.length) return 0;
    for (const { empresa, integrar, ativo } of empresas) {
        const repl = { produtos, empresa, integrar, ativo };
        await executar(`UPDATE ${B('publico')}.produto_tray_filial SET INTEGRAR_TRAY = :integrar, TRAY_ATIVO = :ativo WHERE PRODUTO_ID IN (:produtos) AND EMPRESA_ID = :empresa`, repl, transaction);
        await executar(`INSERT INTO ${B('publico')}.produto_tray_filial (PRODUTO_ID, EMPRESA_ID, INTEGRAR_TRAY, TRAY_ATIVO)
            SELECT p.CODIGO, :empresa, :integrar, :ativo FROM ${B('publico')}.cad_prod p
             WHERE p.CODIGO IN (:produtos) AND NOT EXISTS (SELECT 1 FROM ${B('publico')}.produto_tray_filial f WHERE f.PRODUTO_ID = p.CODIGO AND f.EMPRESA_ID = :empresa)`, repl, transaction);
    }
    return produtos.length;
}

/** Objeto plano para a auditoria: { e1_integrar, e1_ativo, ... } e os rótulos. */
function paraLog(mapa, nomes) {
    const valores = {};
    const rotulos = {};
    const sn = (v) => (v === 'S' ? 'Sim' : 'Não');
    const CAMPOS = [
        ['integrar', 'integrar', (v) => sn(v.integrar)], ['ativo', 'disponível na loja', (v) => sn(v.ativo)],
        ['tipo', 'tipo do código', (v) => NOMES_IDENTIFICADOR[v.tipo_identificador] || v.tipo_identificador], ['agrupador', 'produto pai na loja', (v) => v.agrupador],
        ['saldo', 'saldo enviado', (v) => (v.saldo === 'FIXO' ? `Fixo: ${v.valor_fixo}` : 'Calculado')], ['margem', 'margem de segurança', (v) => v.margem], ['codigos', 'códigos na loja', (v) => v.codigos.join(', ')],
    ];
    for (const [empresa, v] of mapa) {
        for (const [campo, rotulo, ler] of CAMPOS) {
            valores[`e${empresa}_${campo}`] = ler(v);
            rotulos[`e${empresa}_${campo}`] = `Tray (${nomes.get(empresa) || `Empresa ${empresa}`}): ${rotulo}`;
        }
    }
    return { valores, rotulos };
}

module.exports = {
    TIPOS, ARTIGO, IDENTIFICADORES, NOMES_IDENTIFICADOR, MAX_CODIGOS, registro, empresasDaIntegracao, vinculos, validar, codigosEmUso, gravar, marcarProdutosDaGrade, produtosDaGrade, paraLog,
};
