const { QueryTypes } = require('sequelize');
const db_principal = require('../../databases/sq_principal');
const Empresa = require('../../models/parametro/empresa');
const helper = require('../../utils/helper.util');
const auditoria = require('../../utils/auditoria');
const bancoEmpresa = require('../../utils/banco_empresa');
const filiais = require('../../utils/filiais_usuario');
const configuracao = require('../../services/integracao/distribuidor/configuracao');
const { chamadaPermitida } = require('../../services/integracao/distribuidor/cliente_http');
const { testarConexao } = require('../../services/integracao/distribuidor/conexao');
const cron = require('../../services/integracao/distribuidor/cron');

/*
 * Integração API Distribuidor — configuração por empresa. Tabela do desktop ${DB_PREFIX}_principal.integracao_distribuidor
 * (+ colunas da web) e integracao_distribuidor_pagamento (só da web: forma do distribuidor → forma do SAX).
 *
 *   GET  /integracao/distribuidor/empresa/:id              configuração (senha e identificador: só possui_*)   1014.01 / 315.01
 *   PUT  /integracao/distribuidor/empresa/:id              grava (senha e identificador vazios mantêm)         1014.03 / 315.03
 *   POST /integracao/distribuidor/testar                   testa com o gravado + o digitado (só consultas)     1014.06 / 315.03
 *   GET  /integracao/distribuidor/empresa/:id/pagamentos   ligação das formas de pagamento                     1014.01 / 315.01
 *   PUT  /integracao/distribuidor/empresa/:id/pagamentos   grava a lista inteira                               1014.03 / 315.03
 */

const PERMISSOES = { consultar: ['1014.01', '315.01'], alterar: ['1014.03', '315.03'], testar: ['1014.06', '315.03'] };
const CAMINHO_1014 = 'Cadastros &gt; Colaboradores &gt; Busque o Vendedor &gt; Coluna de Ações &gt; Permissões de Acesso &gt; Aba Venda e Faturamento &gt; Supervisor &gt; 1014 - Parâmetros das integrações';
const FUNCOES = {
    consultar: `${CAMINHO_1014} &gt; Marcar Consultar (1014.01)`, alterar: `${CAMINHO_1014} &gt; Marcar Alterar (1014.03)`, testar: `${CAMINHO_1014} &gt; Marcar Testar conexão (1014.06)`,
};
const NAO_LIBERADA = 'Empresa não encontrada ou não liberada para você (Cadastros > Colaboradores > Liberação de filial).';
const P = () => bancoEmpresa.prefixo();
const texto = (v) => String(v ?? '').trim();
const consultar = (sql, replacements = {}, transaction = null) => db_principal.query(sql, { type: QueryTypes.SELECT, replacements, transaction });
const executar = (sql, replacements = {}, transaction = null) => db_principal.query(sql, { replacements, transaction });
const LOG = {
    tabela: 'integracao_distribuidor', entidade: 'Integração API Distribuidor',
    rotulos: {
        ativo: 'Integração ativa', processado_por: 'Processada por', url: 'Endereço da API', usuario: 'Usuário', senha: 'Senha', identificador: 'Identificador',
        situacao_pedido: 'O pedido entra como', sku_produto: 'Código do produto', produto_comissao_id: 'Produto da comissão', vendedor_padrao_id: 'Vendedor padrão',
        setor_pedido_id: 'Setor de estoque dos pedidos', tipo_recebimento_padrao_id: 'Tipo de recebimento padrão', forma_pagamento_padrao_id: 'Forma de pagamento padrão',
        status_cancelados: 'Status de cancelado', enviar_produtos: 'Enviar produtos', tabela_preco_produto_id: 'Tabela de preços enviada', calculo_estoque: 'Cálculo do estoque',
        setores_estoque: 'Setores do estoque enviado',
    },
};
const LOG_PAGAMENTO = {
    tabela: 'integracao_distribuidor_pagamento', entidade: 'API Distribuidor: forma de pagamento',
    rotulos: { forma: 'Código no distribuidor', descricao: 'Descrição', forma_pagamento_id: 'Forma de pagamento', tipo_recebimento_id: 'Tipo de recebimento' },
};
const SEGREDOS = [['senha', 'Senha', 200], ['identificador', 'Identificador', 200]];

async function temPermissao(req, tipo) {
    for (const codigo of PERMISSOES[tipo]) if (await helper.verificarPermissao(codigo, req.userId)) return true;
    return false;
}
function semPermissao(res, acao, tipo) {
    return res.status(403).json({
        message: `Você não tem permissão para ${acao}.<br><br><b>Solicite a um supervisor a liberação no caminho:</b><br><small>${FUNCOES[tipo]}</small>`, permissao: PERMISSOES[tipo][0],
    });
}
async function empresaExiste(id, req) {
    if (!/^\d+$/.test(String(id)) || !(await filiais.liberada(req, Number(id)))) return false;
    return !!(await Empresa.findOne({ where: { codigo: Number(id) }, attributes: ['codigo'] }));
}
function erroInterno(res, onde, erro, mensagem) {
    if (erro instanceof configuracao.ErroConfiguracao) return res.status(409).json({ message: erro.message });
    console.error(`Erro em distribuidor.${onde}:`, erro && erro.message);
    return res.status(500).json({ message: mensagem });
}

async function contagens(empresaId) {
    const um = async (sql) => {
        try { const [l] = await consultar(sql, { empresa: Number(empresaId) }); return Number(l && l.qtd) || 0; } catch (e) { return null; }
    };
    const pedido = `SELECT COUNT(*) qtd FROM ${P()}_principal.pedido_distribuidor WHERE EMPRESA_ID = :empresa`;
    return {
        pedidos_pendentes: await um(`${pedido} AND SITUACAO = 'E'`),
        pedidos_com_pendencia: await um(`${pedido} AND SITUACAO = 'I' AND IFNULL(PENDENCIA, '') <> ''`),
        pedidos_alterados: await um(`${pedido} AND SITUACAO = 'I' AND ASSINATURA <> ASSINATURA_LIDA`),
        fila: await um(`SELECT COUNT(*) qtd FROM ${P()}_principal.pendencias_integracao WHERE API = 'DISTRIBUIDOR' AND EMPRESA_ID = :empresa`),
        chamadas_com_erro_24h: await um(`SELECT COUNT(*) qtd FROM ${P()}_xlog.log_distribuidor WHERE EMPRESA_ID = :empresa AND (STATUS = 0 OR STATUS >= 400) AND DATA >= DATE_SUB(NOW(), INTERVAL 1 DAY)`),
    };
}

/** Nomes dos campos de busca da tela. */
async function nomes(t) {
    const nome = async (codigo, sql) => {
        if (!(Number(codigo) > 0)) return '';
        const [l] = await consultar(sql, { c: Number(codigo) });
        return l ? texto(l.nome) : '';
    };
    return {
        vendedor_padrao_nome: await nome(t.vendedor_padrao_id, `SELECT COALESCE(NULLIF(TRIM(NOME), ''), APELIDO) nome FROM ${P()}_publico.cad_vend WHERE CODIGO = :c`),
        produto_comissao_nome: await nome(t.produto_comissao_id, `SELECT DESCRICAO nome FROM ${P()}_publico.cad_prod WHERE CODIGO = :c`),
    };
}

/** Configuração para a tela (sem segredos), também quando a empresa ainda não tem linha. */
async function paraTela(empresaId) {
    const l = await configuracao.linha(empresaId);
    const conf = configuracao.montar(l || { EMPRESA_ID: Number(empresaId), ATIVO: 'N' });
    return {
        configurado: !!l, ...configuracao.paraTela(conf, l), setores_estoque: await configuracao.setoresEstoque(conf),
        ambiente: { chamadas_liberadas: chamadaPermitida(conf.urlBase), rotina_agendada: cron.ligado(), cifra_configurada: configuracao.cifraDisponivel() },
    };
}

/** Versão para o log de auditoria: senha e identificador só como "configurado"/"alterado". */
function paraLog(t, trocados = {}) {
    const r = Object.fromEntries(Object.keys(LOG.rotulos).map((c) => [c, t[c]]));
    for (const [campo] of SEGREDOS) r[campo] = trocados[campo] || (t[`possui_${campo}`] ? 'configurado' : '');
    r.setores_estoque = t.setores_estoque.map((x) => x.setor).join(', ');
    r.situacao_pedido = t.situacao_pedido === 'PEDIDO' ? 'Pedido aprovado' : 'Orçamento';
    return r;
}

const inteiroOuNulo = (v) => (v === null || v === undefined || texto(v) === '' ? null : (/^\d{1,9}$/.test(texto(v)) ? Number(texto(v)) || null : NaN));

/** Problemas dos códigos que não existem: [[codigo, 'tipo'|'forma'|'tabela'|'setor'|'vendedor'|'produto', rótulo]]. */
async function inexistentes(lista) {
    const SQL = {
        tipo: `SELECT 1 x FROM ${P()}_financeiro.tip_rece WHERE CODIGO = :c AND IFNULL(ATIVO, 'S') = 'S'`, forma: `SELECT 1 x FROM ${P()}_publico.cad_fpgt WHERE CODIGO = :c AND IFNULL(ATIVO, 'S') = 'S'`,
        tabela: `SELECT 1 x FROM ${P()}_publico.tab_precos WHERE CODIGO = :c`, setor: `SELECT 1 x FROM ${P()}_principal.setores WHERE CODIGO = :c`,
        vendedor: `SELECT 1 x FROM ${P()}_publico.cad_vend WHERE CODIGO = :c`, produto: `SELECT 1 x FROM ${P()}_publico.cad_prod WHERE CODIGO = :c`,
    };
    const problemas = [];
    const vistos = new Map();
    for (const [codigo, tipo, rotulo] of lista) {
        if (!(codigo > 0)) continue;
        const chave = `${tipo}:${codigo}`;
        if (!vistos.has(chave)) vistos.set(chave, (await consultar(SQL[tipo], { c: codigo })).length > 0);
        if (!vistos.get(chave)) problemas.push(`${rotulo}: o código ${codigo} não existe${['tipo', 'forma'].includes(tipo) ? ' ou está inativo' : ''}`);
    }
    return problemas;
}

module.exports.obter = async function (req, res) {
    try {
        if (!await temPermissao(req, 'consultar')) return semPermissao(res, 'consultar a integração API Distribuidor', 'consultar');
        if (!await empresaExiste(req.params.id, req)) return res.status(404).json({ message: NAO_LIBERADA });
        const dados = await paraTela(req.params.id);
        res.json({ ...dados, ...(await nomes(dados)), contagens: await contagens(req.params.id) });
    } catch (erro) { erroInterno(res, 'obter', erro, 'Erro ao consultar a integração API Distribuidor.'); }
};

module.exports.salvar = async function (req, res) {
    const empresaId = Number(req.params.id);
    try {
        if (!await temPermissao(req, 'alterar')) return semPermissao(res, 'alterar a integração API Distribuidor', 'alterar');
        if (!await empresaExiste(req.params.id, req)) return res.status(404).json({ message: NAO_LIBERADA });
        const b = req.body || {};
        const antes = await paraTela(empresaId);
        const valor = (campo) => (b[campo] !== undefined ? b[campo] : antes[campo]);
        const opcao = (campo, lista, padrao) => { const v = texto(valor(campo) || padrao).toUpperCase(); if (!lista.includes(v)) { problemas.push(`${LOG.rotulos[campo]}: opção inválida`); return padrao; } return v; };
        const problemas = [];

        const ativo = opcao('ativo', ['S', 'N'], 'N');
        const processadoPor = opcao('processado_por', ['DESKTOP', 'WEB'], 'DESKTOP');
        const situacao = opcao('situacao_pedido', ['ORCAMENTO', 'PEDIDO'], 'ORCAMENTO');
        const sku = opcao('sku_produto', configuracao.SKUS, 'CODIGO');
        const enviar = opcao('enviar_produtos', ['S', 'N'], 'N');
        const calculo = opcao('calculo_estoque', configuracao.CALCULOS_ESTOQUE, 'ESTOQUE_ATUAL');
        const url = texto(valor('url'));
        if (url && (!/^https?:\/\/[^\s/]+\S*$/i.test(url) || url.length > 500)) problemas.push('Endereço da API inválido (comece com https:// e use até 500 caracteres)');
        const usuario = texto(valor('usuario'));
        if (usuario.length > 200) problemas.push('Usuário aceita no máximo 200 caracteres');
        const statusTexto = texto(valor('status_cancelados'));
        const status = configuracao.listaDeNumeros(statusTexto);
        if (statusTexto && !/^[\d\s,;]+$/.test(statusTexto)) problemas.push('Status de cancelado: informe só números, separados por vírgula');
        if (status.join(',').length > 50) problemas.push('Status de cancelado: códigos demais');
        const codigos = {};
        const conferir = [];
        for (const [campo, tipo] of [['produto_comissao_id', 'produto'], ['vendedor_padrao_id', 'vendedor'], ['setor_pedido_id', 'setor'], ['tipo_recebimento_padrao_id', 'tipo'],
            ['forma_pagamento_padrao_id', 'forma'], ['tabela_preco_produto_id', 'tabela']]) {
            codigos[campo] = inteiroOuNulo(valor(campo));
            if (Number.isNaN(codigos[campo])) { problemas.push(`${LOG.rotulos[campo]}: código inválido`); codigos[campo] = null; }
            conferir.push([codigos[campo], tipo, LOG.rotulos[campo]]);
        }
        let setores = antes.setores_estoque.map((x) => x.setor);
        if (b.setores_estoque !== undefined) {
            const lista = Array.isArray(b.setores_estoque) ? [...new Set(b.setores_estoque.map((x) => Number(x && x.setor !== undefined ? x.setor : x)))] : [NaN];
            if (lista.some((x) => !(x > 0))) problemas.push('Setores do estoque enviado inválidos');
            else setores = lista;
        }
        if (setores.join(',').length > 200) problemas.push('Setores do estoque enviado: setores demais');
        setores.forEach((x) => conferir.push([x, 'setor', 'Setores do estoque enviado']));
        const novos = {};
        for (const [campo, rotulo, max] of SEGREDOS) {
            const v = texto(b[campo]);
            if (v.length > max) problemas.push(`${rotulo} aceita no máximo ${max} caracteres`);
            if (v) novos[campo] = v;
        }
        problemas.push(...await inexistentes(conferir));

        // Acesso que valerá depois de gravar: o digitado, o da web e, no que faltar, o que o desktop gravou
        const atual = await configuracao.linha(empresaId);
        const conf = configuracao.montar(atual);
        const acesso = { usuario, senha: conf && !conf.erroCredenciais ? conf.senha : '', identificador: conf && !conf.erroCredenciais ? conf.identificador : '', ...novos };
        if (ativo === 'S') {
            const falta = [[url, 'Endereço da API'], [acesso.usuario, 'Usuário'], [acesso.senha, 'Senha'], [acesso.identificador, 'Identificador']].filter(([v]) => !v).map(([, r]) => r);
            if (falta.length) problemas.push(`Para ligar, informe: ${falta.join(', ')}`);
            if (processadoPor === 'WEB') {
                for (const campo of ['vendedor_padrao_id', 'setor_pedido_id', 'tipo_recebimento_padrao_id']) if (!codigos[campo]) problemas.push(`Para importar pelo MaestriaTech, escolha: ${LOG.rotulos[campo]}`);
                if (enviar === 'S' && !codigos.tabela_preco_produto_id) problemas.push('Para enviar os produtos, escolha a tabela de preços');
                if (enviar === 'S' && !setores.length) problemas.push('Para enviar os produtos, escolha os setores do estoque');
            }
        }
        if (problemas.length) return res.status(422).json({ message: `Revise os campos: ${problemas.join('; ')}.`, campos: problemas });

        const web = processadoPor === 'WEB';
        const mudouAcesso = Object.keys(novos).length > 0 || url !== antes.url || usuario !== antes.usuario;
        const repl = {
            empresa: empresaId, ativo, processado: web ? 'WEB' : null, url, credenciais: configuracao.cifrarCredenciais(empresaId, acesso), situacao, sku, comissao: codigos.produto_comissao_id || 0,
            vendedor: codigos.vendedor_padrao_id, setor: codigos.setor_pedido_id, tipo: codigos.tipo_recebimento_padrao_id, forma: codigos.forma_pagamento_padrao_id, status: status.join(',') || null,
            enviar, tabela: codigos.tabela_preco_produto_id, calculo, setores: setores.join(',') || null,
        };
        // Usuário, senha, identificador e token do desktop não são tocados: os da web ficam cifrados em CREDENCIAIS_WEB
        await db_principal.transaction(async (t) => {
            let id = atual ? atual.ID : null;
            if (!id) {
                await executar(`INSERT INTO ${P()}_principal.integracao_distribuidor (EMPRESA_ID, ATIVO, INTEGRAR_PRODUTO, INTEGRAR_ESTOQUE) VALUES (:empresa, 'N', 'N', 'N')`, repl, t);
                id = (await consultar(`SELECT ID FROM ${P()}_principal.integracao_distribuidor WHERE EMPRESA_ID = :empresa ORDER BY ID LIMIT 1`, repl, t))[0].ID;
            }
            await executar(`UPDATE ${P()}_principal.integracao_distribuidor SET ATIVO = :ativo, PROCESSADO_POR = :processado, URL = :url, CREDENCIAIS_WEB = :credenciais, ${mudouAcesso ? 'TOKEN_WEB = NULL,' : ''}
                SINCRONIZAR_PEDIDOS_ORCAMENTOS = :situacao, SKU_PRODUTO = :sku, PRODUTO_ID = :comissao, VENDEDOR_PADRAO_ID = :vendedor, SETOR_PEDIDO_ID = :setor,
                TIPO_RECEBIMENTO_PADRAO_ID = :tipo, FORMA_PAGAMENTO_PADRAO_ID = :forma, STATUS_CANCELADOS = :status, INTEGRAR_PRODUTO = :enviar, TABELA_PRECO_PRODUTO_ID = :tabela,
                CALCULO_ESTOQUE = :calculo, SETORES_ESTOQUE = :setores, ${web ? "INTEGRACAO_AUTOMATICA = 'N'," : ''} DATA_ALTERACAO_WEB = NOW() WHERE ID = :id`, { ...repl, id }, t);
        });
        const depois = await paraTela(empresaId);
        const trocados = Object.fromEntries(Object.keys(novos).map((k) => [k, antes[`possui_${k}`] ? 'alterado' : 'configurado']));
        await auditoria.registrar(req, {
            ...LOG, registroId: empresaId, acao: atual ? 'A' : 'I', descricao: `empresa ${empresaId}`, antes: atual ? paraLog(antes) : null, depois: paraLog(depois, trocados),
        });
        if (ativo === 'S') {
            await require('../parametro/integracoes').registrarAtivacao(req, empresaId, 'distribuidor')
                .catch((e) => console.error('Distribuidor: falha ao registrar a ativação na loja de integrações:', e.message));
        }
        res.json({ message: 'Integração API Distribuidor salva.', data: { ...depois, ...(await nomes(depois)) } });
    } catch (erro) { erroInterno(res, 'salvar', erro, 'Erro ao salvar a integração API Distribuidor.'); }
};

/** Testa com o que está gravado e o que veio na tela (campos vazios usam os gravados). Só consultas. */
module.exports.testar = async function (req, res) {
    try {
        if (!await temPermissao(req, 'testar')) return semPermissao(res, 'testar a integração API Distribuidor', 'testar');
        const b = req.body || {};
        if (!await empresaExiste(b.empresa_id, req)) return res.status(404).json({ message: NAO_LIBERADA });
        const gravada = (await configuracao.configuracao(b.empresa_id)) || configuracao.montar({ EMPRESA_ID: b.empresa_id, ATIVO: 'N' });
        const url = texto(b.url) || gravada.url;
        if (url && !/^https?:\/\//i.test(url)) return res.status(422).json({ message: 'Revise os campos: Endereço da API inválido.', campos: ['Endereço da API inválido'] });
        const conf = { ...gravada, url, urlBase: configuracao.urlBase(url), token: '' };
        for (const c of configuracao.CAMPOS_SEGREDO) conf[c] = texto(b[c]) || gravada[c];
        // O token do teste só é guardado quando o acesso testado é o gravado
        const igual = conf.urlBase === gravada.urlBase && configuracao.CAMPOS_SEGREDO.every((c) => conf[c] === gravada[c]);
        res.json(await testarConexao(conf, igual ? {} : { gravarToken: async () => {} }));
    } catch (erro) { erroInterno(res, 'testar', erro, 'Erro ao testar a integração API Distribuidor.'); }
};

// ------------------------------------------------------------------------------------------- formas de pagamento

module.exports.pagamentos = async function (req, res) {
    try {
        if (!await temPermissao(req, 'consultar')) return semPermissao(res, 'consultar a integração API Distribuidor', 'consultar');
        if (!await empresaExiste(req.params.id, req)) return res.status(404).json({ message: NAO_LIBERADA });
        const empresa = Number(req.params.id);
        // Formas vistas nos pedidos e ainda sem ligação: valem com o mesmo código do SAX, quando ele existe
        const semLigacao = await consultar(`SELECT p.FORMA_PAGAMENTO forma, COUNT(*) pedidos, MAX(f.CODIGO) forma_sax, MAX(TRIM(f.DESCRICAO)) forma_sax_nome FROM ${P()}_principal.pedido_distribuidor p
              LEFT JOIN ${P()}_publico.cad_fpgt f ON f.CODIGO = p.FORMA_PAGAMENTO AND IFNULL(f.ATIVO, 'S') = 'S'
             WHERE p.EMPRESA_ID = :empresa AND p.FORMA_PAGAMENTO > 0
               AND NOT EXISTS (SELECT 1 FROM ${P()}_principal.integracao_distribuidor_pagamento d WHERE d.EMPRESA_ID = p.EMPRESA_ID AND d.FORMA = p.FORMA_PAGAMENTO)
             GROUP BY p.FORMA_PAGAMENTO ORDER BY pedidos DESC LIMIT 100`, { empresa });
        res.json({
            empresa_id: empresa, data: await configuracao.formasPagamento(empresa),
            formas_sem_ligacao: semLigacao.map((x) => ({ forma: Number(x.forma), pedidos: Number(x.pedidos), forma_sax: Number(x.forma_sax) || null, forma_sax_nome: x.forma_sax_nome || '' })),
        });
    } catch (erro) { erroInterno(res, 'pagamentos', erro, 'Erro ao consultar as formas de pagamento da API Distribuidor.'); }
};

module.exports.salvarPagamentos = async function (req, res) {
    try {
        if (!await temPermissao(req, 'alterar')) return semPermissao(res, 'alterar a integração API Distribuidor', 'alterar');
        if (!await empresaExiste(req.params.id, req)) return res.status(404).json({ message: NAO_LIBERADA });
        const empresa = Number(req.params.id);
        const entrada = Array.isArray((req.body || {}).formas) ? req.body.formas : null;
        const problemas = entrada ? [] : ['Envie a lista de formas de pagamento (formas: [...])'];
        const itens = (entrada || []).map((m, i) => ({
            linha: i + 1, forma: inteiroOuNulo(m && m.forma), descricao: texto(m && m.descricao).slice(0, 100) || null,
            forma_pagamento_id: inteiroOuNulo(m && m.forma_pagamento_id), tipo_recebimento_id: inteiroOuNulo(m && m.tipo_recebimento_id),
        }));
        const vistos = new Map();
        for (const it of itens) {
            const nome = it.forma > 0 ? `Forma ${it.forma}` : `Linha ${it.linha}`;
            if (!(it.forma > 0)) problemas.push(`Linha ${it.linha}: informe o código da forma no distribuidor (número)`);
            else if (vistos.has(it.forma)) problemas.push(`${nome}: repetida (linhas ${vistos.get(it.forma)} e ${it.linha})`);
            else vistos.set(it.forma, it.linha);
            if (!(it.forma_pagamento_id > 0)) problemas.push(`${nome}: escolha a forma de pagamento do MaestriaTech`);
            if (Number.isNaN(it.tipo_recebimento_id)) problemas.push(`${nome}: tipo de recebimento inválido`);
        }
        problemas.push(...await inexistentes(itens.flatMap((i) => [[i.forma_pagamento_id, 'forma', `Forma ${i.forma}`], [i.tipo_recebimento_id, 'tipo', `Forma ${i.forma}, tipo de recebimento`]])));
        if (problemas.length) return res.status(422).json({ message: `Revise os campos: ${problemas.join('; ')}.`, campos: problemas });

        const plano = (x) => ({ forma: Number(x.forma), descricao: x.descricao || null, forma_pagamento_id: Number(x.forma_pagamento_id) || null, tipo_recebimento_id: Number(x.tipo_recebimento_id) || null });
        const logs = [];
        await db_principal.transaction(async (t) => {
            const restantes = new Map((await configuracao.formasPagamento(empresa, t)).map((a) => [Number(a.forma), a]));
            for (const it of itens) {
                const velho = restantes.get(it.forma);
                restantes.delete(it.forma);
                const depois = plano(it);
                if (velho && JSON.stringify(plano(velho)) === JSON.stringify(depois)) continue;
                await executar(`INSERT INTO ${P()}_principal.integracao_distribuidor_pagamento (EMPRESA_ID, FORMA, DESCRICAO, FORMA_PAGAMENTO_ID, TIPO_RECEBIMENTO_ID, USUARIO_ID, DATA_ALTERACAO)
                    VALUES (:empresa, :forma, :descricao, :forma_pagamento_id, :tipo_recebimento_id, :usuario, NOW())
                    ON DUPLICATE KEY UPDATE DESCRICAO = VALUES(DESCRICAO), FORMA_PAGAMENTO_ID = VALUES(FORMA_PAGAMENTO_ID), TIPO_RECEBIMENTO_ID = VALUES(TIPO_RECEBIMENTO_ID),
                        USUARIO_ID = VALUES(USUARIO_ID), DATA_ALTERACAO = NOW()`, { ...depois, empresa, usuario: Number(req.userId) || null }, t);
                logs.push({ forma: it.forma, acao: velho ? 'A' : 'I', antes: velho ? plano(velho) : null, depois });
            }
            for (const r of restantes.values()) {
                await executar(`DELETE FROM ${P()}_principal.integracao_distribuidor_pagamento WHERE ID = :id`, { id: r.id }, t);
                logs.push({ forma: r.forma, registroId: r.id, acao: 'E', antes: plano(r), depois: null });
            }
        });
        const lista = await configuracao.formasPagamento(empresa);
        for (const { forma, ...l } of logs) {
            await auditoria.registrar(req, { registroId: (lista.find((x) => Number(x.forma) === Number(forma)) || {}).id, ...LOG_PAGAMENTO, ...l, descricao: `empresa ${empresa}: forma ${forma} do distribuidor` });
        }
        res.json({ message: `Formas de pagamento salvas (${lista.length} ligação(ões)).`, data: lista, alteracoes: logs.length });
    } catch (erro) { erroInterno(res, 'salvarPagamentos', erro, 'Erro ao salvar as formas de pagamento da API Distribuidor.'); }
};

module.exports.PERMISSOES = PERMISSOES;
