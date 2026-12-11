const { QueryTypes } = require('sequelize');
const db_principal = require('../../databases/sq_principal');
const helper = require('../../utils/helper.util');
const auditoria = require('../../utils/auditoria');
const bancoEmpresa = require('../../utils/banco_empresa');
const filiais = require('../../utils/filiais_usuario');
const xkeychat = require('../../services/integracao/xkeychat');
const fila = require('../../services/integracao/xkeychat_fila');
const cron = require('../../services/integracao/xkeychat_cron');
const filtrosTela = require('./xkeychat_filtros');
const { compilar, ErroFiltro } = require('../../utils/filtro_avancado');

/*
 * XKEYchat (WhatsApp oficial da Xkey) no SAX Web. Permissão 1032 - XKEYchat:
 *   .01 Consultar envios  .02 Configurar a integração  .03 Enviar mensagens  .04 Reenviar e cancelar envios
 *   .05 Relatórios        .06 Configurar a cobrança automática
 * (a configuração também abre com 1014 - Parâmetros das integrações e 315 - Cadastro/parâmetros de empresas.)
 *
 *   GET  /xkeychat/empresa/:id                      configuração (o token nunca volta: possui_token)
 *   PUT  /xkeychat/empresa/:id                      grava (token vazio mantém o atual)                       1032.02
 *   POST /xkeychat/empresa/:id/testar               lista os canais com o token gravado (ou o informado)    1032.02
 *   GET  /xkeychat/empresa/:id/cadastros/:tipo      canais, templates, equipes, atendentes, chatbots, carteiras
 *   GET  /xkeychat/ativo?empresa=                   { ativo } — o envio por WhatsApp vem ligado nas telas quando ativo
 *   GET  /xkeychat/envios                           envios (filtros, colunas, filtro avançado)              1032.01
 *   GET  /xkeychat/envios/filtros                   catálogo do filtro avançado
 *   GET  /xkeychat/envios/:id                       um envio (com o texto)                                   1032.01
 *   POST /xkeychat/envios/reenviar  { ids }         volta para a fila (falha ou cancelado)                   1032.04
 *   POST /xkeychat/envios/cancelar  { ids }         cancela os que ainda estão na fila                       1032.04
 *   POST /xkeychat/envios/:id/situacao              consulta a situação no XKEYchat                          1032.01
 *   POST /xkeychat/mensagem                         mensagem (com anexos) para vários clientes               1032.03
 */

const CAMINHO = 'Cadastros &gt; Colaboradores &gt; Busque o Vendedor &gt; Coluna de Ações &gt; Permissões de Acesso &gt; Aba Venda e Faturamento &gt; Configurações &gt; 1032 - MaestriaTech Chat';
const PERMISSOES = {
    consultar: { codigos: ['1032.01', '1032.02', '1014.01', '315.01'], funcao: 'Consultar envios (1032.01)' },
    configurar: { codigos: ['1032.02', '1014.03', '315.03'], funcao: 'Configurar a integração (1032.02)' },
    enviar: { codigos: ['1032.03'], funcao: 'Enviar mensagens (1032.03)' },
    reenviar: { codigos: ['1032.04'], funcao: 'Reenviar e cancelar envios (1032.04)' },
    relatorios: { codigos: ['1032.05'], funcao: 'Relatórios (1032.05)' },
    cobranca: { codigos: ['1032.06'], funcao: 'Configurar a cobrança automática (1032.06)' },
};

const P = () => bancoEmpresa.prefixo();
const texto = (v) => String(v ?? '').trim();
const n = (v) => Number(v) || 0;
const NAO_LIBERADA = 'Empresa não encontrada ou não liberada para você (Cadastros > Colaboradores > Liberação de filial).';
const consultar = (sql, replacements) => db_principal.query(sql, { type: QueryTypes.SELECT, replacements });

async function pode(req, tipo) {
    for (const codigo of PERMISSOES[tipo].codigos) if (await helper.verificarPermissao(codigo, req.userId)) return true;
    return false;
}
function semPermissao(res, acao, tipo) {
    return res.status(403).json({
        message: `Você não tem permissão para ${acao}.<br><br><b>Solicite a um supervisor a liberação no caminho:</b><br><small>${CAMINHO} &gt; Marcar ${PERMISSOES[tipo].funcao}</small>`,
        permissao: PERMISSOES[tipo].codigos[0],
    });
}
async function empresaLiberada(req, id) {
    if (!/^\d+$/.test(String(id))) return false;
    if (!(await filiais.liberada(req, Number(id)))) return false;
    const [e] = await consultar(`SELECT FILIAL FROM ${P()}_principal.empresas WHERE FILIAL = :id`, { id: Number(id) });
    return !!e;
}
function erroInterno(res, onde, erro, mensagem) {
    console.error(`Erro em MaestriaTech Chat.${onde}:`, erro);
    if (!res.headersSent) res.status(500).json({ message: mensagem });
}
const lerIds = (body) => [...new Set((Array.isArray(body && body.ids) ? body.ids : String((body && body.ids) || '').split(',')).map(n).filter(Boolean))];

// ------------------------------------------------------------------------------------------ configuração

function baseUrl(req) {
    if (bancoEmpresa.config('API_URL_PUBLICA')) return bancoEmpresa.config('API_URL_PUBLICA');
    const protocolo = String(req.headers['x-forwarded-proto'] || req.protocol || 'http').split(',')[0].trim();
    return `${protocolo}://${req.headers['x-forwarded-host'] || req.get('host')}`;
}

async function webhookUrl(req, empresaId) {
    try {
        const servico = require('../../services/parametro/empresa_parametros');
        const r = await servico.obterPorEmpresa(empresaId, baseUrl(req));
        return (r && (r.whatsapp_webhook_url || (r.data && r.data.whatsapp_webhook_url))) || '';
    } catch (e) { return ''; }
}

async function contagens(empresaId) {
    const [c] = await consultar(`SELECT SUM(SITUACAO IN ('PENDENTE','ENVIANDO')) fila, SUM(SITUACAO = 'FALHA' AND DATA_CADASTRO >= :semana) falhas,
        SUM(SITUACAO IN ('ENVIADO','ENTREGUE','LIDO') AND DATA_CADASTRO >= :hoje) hoje
        FROM ${P()}_principal.xkeychat_envio WHERE EMPRESA_ID = :e`, { e: Number(empresaId), semana: fila._interno.agora(-7 * 86400).slice(0, 10), hoje: fila._interno.agora().slice(0, 10) })
        .catch(() => [{}]);
    return { fila: n(c && c.fila), falhas_semana: n(c && c.falhas), enviados_hoje: n(c && c.hoje) };
}

async function paraTela(req, empresaId) {
    const conf = await xkeychat.configuracao(empresaId);
    const base = {
        empresa_id: Number(empresaId), configurado: !!conf,
        ambiente: { chamadas_liberadas: xkeychat.chamadaPermitida((conf && conf.url) || xkeychat.URL_PADRAO), rotina_agendada: cron.ligado() },
        webhook_url: await webhookUrl(req, empresaId), contagens: await contagens(empresaId),
    };
    if (!conf) return { ...base, ativo: 'N', url: xkeychat.URL_PADRAO, possui_token: false, canal: '', nome_contato: '', automatica: 'N' };
    return { ...base, ativo: conf.ativo ? 'S' : 'N', url: conf.url, possui_token: conf.tokenConfigurado, canal: conf.canal, nome_contato: conf.nomeContato, automatica: conf.automatica ? 'S' : 'N' };
}

const LOG = {
    tabela: 'integracao_helena', entidade: 'Integração MaestriaTech Chat',
    rotulos: { ativo: 'Integração ativa', url: 'Endereço da API', token: 'Token de acesso', canal: 'Canal padrão', nome_contato: 'Nome do contato' },
};
const paraLog = (t, tokenTrocado) => (t ? { ativo: t.ativo, url: t.url, token: tokenTrocado ? 'alterado' : (t.possui_token ? 'configurado' : ''), canal: t.canal || '', nome_contato: t.nome_contato || '' } : null);

module.exports.obter = async function (req, res) {
    try {
        if (!await pode(req, 'consultar')) return semPermissao(res, 'consultar a integração com o MaestriaTech Chat', 'consultar');
        if (!await empresaLiberada(req, req.params.id)) return res.status(404).json({ message: NAO_LIBERADA });
        res.json(await paraTela(req, req.params.id));
    } catch (erro) { erroInterno(res, 'obter', erro, 'Erro ao consultar a integração com o MaestriaTech Chat.'); }
};

module.exports.salvar = async function (req, res) {
    if (!await pode(req, 'configurar')) return semPermissao(res, 'alterar a integração com o MaestriaTech Chat', 'configurar');
    const empresaId = req.params.id;
    try {
        if (!await empresaLiberada(req, empresaId)) return res.status(404).json({ message: NAO_LIBERADA });
        const b = req.body || {};
        const erros = [];
        const ativo = b.ativo === 'S' || b.ativo === true ? 'S' : 'N';
        const url = texto(b.url).replace(/\/+$/, '') || xkeychat.URL_PADRAO;
        if (!/^https?:\/\/[^\s/]+/i.test(url)) erros.push('Endereço da API: informe um endereço começando com https://.');
        const token = texto(b.token).replace(/^Bearer\s+/i, '');
        const canalBruto = texto(b.canal);
        const canal = canalBruto ? (xkeychat.telefone(canalBruto) || '') : '';
        if (canalBruto && !canal) erros.push('Canal padrão: escolha um canal da lista (telefone do canal).');
        const nomeContato = texto(b.nome_contato).slice(0, 500);
        const antes = await paraTela(req, empresaId);
        if (ativo === 'S' && !token && !antes.possui_token) erros.push('Token de acesso: obrigatório para ativar a integração.');
        if (erros.length) return res.status(422).json({ message: erros.join('<br>'), erros });
        const campos = { ativo, url, canal: canal || '<NENHUM>', nome: nomeContato, empresa: Number(empresaId) };
        if (antes.configurado) {
            await db_principal.query(`UPDATE ${P()}_principal.integracao_helena SET ATIVO = :ativo, URL = :url, CANAL = :canal, NOME_CONTATO = :nome${token ? ', TOKEN = :token' : ''}
                WHERE EMPRESA_ID = :empresa`, { replacements: { ...campos, token } });
        } else {
            await db_principal.query(`INSERT INTO ${P()}_principal.integracao_helena (EMPRESA_ID, ATIVO, URL, TOKEN, INTEGRACAO_AUTOMATICA, CANAL, NOME_CONTATO)
                VALUES (:empresa, :ativo, :url, :token, 'N', :canal, :nome)`, { replacements: { ...campos, token } });
        }
        const depois = await paraTela(req, empresaId);
        await auditoria.registrar(req, { ...LOG, registroId: Number(empresaId), acao: antes.configurado ? 'A' : 'I', antes: paraLog(antes.configurado ? antes : null), depois: paraLog(depois, !!token), descricao: `empresa ${empresaId}` });
        res.json({ message: 'Integração com o MaestriaTech Chat gravada.', ...depois });
    } catch (erro) { erroInterno(res, 'salvar', erro, 'Erro ao gravar a integração com o MaestriaTech Chat.'); }
};

module.exports.testar = async function (req, res) {
    if (!await pode(req, 'configurar')) return semPermissao(res, 'testar a integração com o MaestriaTech Chat', 'configurar');
    try {
        if (!await empresaLiberada(req, req.params.id)) return res.status(404).json({ message: NAO_LIBERADA });
        const b = req.body || {};
        const gravada = await xkeychat.configuracao(req.params.id);
        const conf = {
            url: texto(b.url).replace(/\/+$/, '') || (gravada && gravada.url) || xkeychat.URL_PADRAO,
            token: texto(b.token).replace(/^Bearer\s+/i, '') || (gravada && gravada.token) || '',
        };
        if (!conf.token) return res.status(422).json({ message: 'Informe o token de acesso para testar.' });
        if (!xkeychat.chamadaPermitida(conf.url)) return res.status(409).json({ message: 'As chamadas ao MaestriaTech Chat estão desligadas neste servidor (XKEYCHAT_LIBERADO). Fale com o suporte da Xkey.' });
        const r = await xkeychat.testarConexao(conf);
        if (!r.ok) return res.status(422).json({ message: `Não foi possível falar com o MaestriaTech Chat: ${r.erro}`, ok: false });
        res.json({ ok: true, message: `Conexão certa: ${r.canais} canal(is) de WhatsApp na conta.`, canais: r.canais });
    } catch (erro) { erroInterno(res, 'testar', erro, 'Erro ao testar a integração com o MaestriaTech Chat.'); }
};

const cacheCadastros = bancoEmpresa.porEmpresa(() => new Map());
const TIPOS = { canais: 'canais', templates: 'templates', equipes: 'equipes', atendentes: 'atendentes', chatbots: 'chatbots', carteiras: 'carteiras' };

/** Cadastros do XKEYchat (para os campos de vínculo; guardados por 10 minutos). Só login e empresa liberada. */
module.exports.cadastros = async function (req, res) {
    try {
        const tipo = TIPOS[req.params.tipo];
        if (!tipo) return res.status(404).json({ message: 'Lista desconhecida.' });
        if (!await empresaLiberada(req, req.params.id)) return res.status(404).json({ message: NAO_LIBERADA });
        const chave = `${req.params.id}|${tipo}`;
        const cache = cacheCadastros();
        const guardado = cache.get(chave);
        if (guardado && Date.now() - guardado.em < 10 * 60 * 1000 && req.query.atualizar !== '1') return res.json({ data: guardado.dados });
        let conf;
        try { conf = await xkeychat.confAtiva(req.params.id); } catch (erro) { return res.status(409).json({ message: erro.message, data: [] }); }
        const dados = await xkeychat[tipo](conf);
        cache.set(chave, { em: Date.now(), dados });
        res.json({ data: dados });
    } catch (erro) {
        if (erro instanceof xkeychat.ErroXkeychat) return res.status(erro.desligado ? 409 : 502).json({ message: erro.message, data: [] });
        erroInterno(res, 'cadastros', erro, 'Erro ao consultar o MaestriaTech Chat.');
    }
};

/** GET /xkeychat/ativo?empresa= — { ativo, liberado } (sem empresa: alguma empresa liberada ao usuário tem o XKEYchat ativo). */
module.exports.ativo = async function (req, res) {
    try {
        const empresa = n(req.query.empresa);
        if (empresa) {
            if (!(await filiais.liberada(req, empresa))) return res.json({ ativo: false });
            return res.json({ ativo: await xkeychat.ativo(empresa) });
        }
        const linhas = await consultar(`SELECT x.EMPRESA_ID e, TRIM(COALESCE(NULLIF(TRIM(em.NOME_FANTASIA), ''), em.RAZAO_SOCIAL)) nome
            FROM ${P()}_principal.integracao_helena x LEFT JOIN ${P()}_principal.empresas em ON em.FILIAL = x.EMPRESA_ID
            WHERE x.ATIVO = 'S' AND IFNULL(x.TOKEN, '') <> '' ${await filiais.condicao(req, 'x.EMPRESA_ID')}`);
        // empresas: só os códigos (formato usado pelas telas); empresas_nomes: código e nome para as listas de escolha
        res.json({ ativo: linhas.length > 0, empresas: linhas.map((l) => n(l.e)), empresas_nomes: linhas.map((l) => ({ codigo: n(l.e), nome: l.nome || '' })) });
    } catch (erro) { erroInterno(res, 'ativo', erro, 'Erro ao consultar o MaestriaTech Chat.'); }
};

// ------------------------------------------------------------------------------------------------ envios

const ORDEM = {
    id: 'x.ID', data_cadastro: 'x.DATA_CADASTRO', data_envio: 'x.DATA_ENVIO', data_situacao: 'x.DATA_SITUACAO', destinatario: filtrosTela.SQL.DESTINATARIO,
    origem: 'x.ORIGEM', situacao: 'x.SITUACAO', tentativas: 'x.TENTATIVAS', telefone: 'x.TELEFONE', empresa: 'x.EMPRESA_ID',
};
class ErroAvancado extends Error {}

async function montarFiltro(req) {
    const q = req.query || {};
    const onde = ['1 = 1'];
    const repl = {};
    const lista = (v) => String(v || '').split(',').map(texto).filter(Boolean);
    const situacoes = lista(q.situacao).map((s) => s.toUpperCase()).filter((s) => fila.SITUACOES.includes(s));
    if (situacoes.length) { onde.push('x.SITUACAO IN (:situacoes)'); repl.situacoes = situacoes; }
    const origens = lista(q.origem).filter((o) => fila.ORIGENS[o]);
    if (origens.length) { onde.push('x.ORIGEM IN (:origens)'); repl.origens = origens; }
    if (n(q.empresa)) { onde.push('x.EMPRESA_ID = :empresa'); repl.empresa = n(q.empresa); }
    if (n(q.cliente)) { onde.push('x.CLIENTE_ID = :cliente'); repl.cliente = n(q.cliente); }
    if (texto(q.registro_tabela) && n(q.registro_id)) { onde.push('x.REGISTRO_TABELA = :rt AND x.REGISTRO_ID = :ri'); repl.rt = texto(q.registro_tabela); repl.ri = n(q.registro_id); }
    if (/^\d{4}-\d{2}-\d{2}$/.test(texto(q.data_inicial))) { onde.push('x.DATA_CADASTRO >= :di'); repl.di = `${texto(q.data_inicial)} 00:00:00`; }
    if (/^\d{4}-\d{2}-\d{2}$/.test(texto(q.data_final))) { onde.push('x.DATA_CADASTRO <= :df'); repl.df = `${texto(q.data_final)} 23:59:59`; }
    const busca = texto(q.busca);
    if (busca) {
        const digitos = busca.replace(/\D/g, '');
        onde.push(`(x.DESTINATARIO LIKE :busca OR cl.NOME LIKE :busca OR cl.APELIDO LIKE :busca OR x.TEXTO LIKE :busca OR x.ARQUIVO_NOME LIKE :busca OR CAST(x.REGISTRO_ID AS CHAR) = :exato
            ${digitos.length >= 4 ? 'OR x.TELEFONE LIKE :fone' : ''})`);
        repl.busca = `%${busca}%`; repl.exato = busca; repl.fone = `%${digitos}%`;
    }
    if (q.avancado) {
        try {
            const c = compilar(q.avancado, filtrosTela.campos(), { permitido: await filtrosTela.permitido(req) });
            if (c.sql) { onde.push(`(${c.sql})`); Object.assign(repl, c.repl); }
        } catch (erro) {
            if (erro instanceof ErroFiltro) throw new ErroAvancado(erro.message);
            throw erro;
        }
    }
    return { sql: `WHERE ${onde.join(' AND ')} ${await filiais.condicao(req, 'x.EMPRESA_ID')}`, repl };
}

const JUNCOES = () => `LEFT JOIN ${P()}_publico.cad_clie cl ON cl.CODIGO = x.CLIENTE_ID
    LEFT JOIN ${P()}_principal.empresas e ON e.FILIAL = x.EMPRESA_ID`;

const dataHora = (c) => `DATE_FORMAT(${c}, '%Y-%m-%d %H:%i:%s')`;

async function consultarEnvios(req, { todas = false } = {}) {
    const q = req.query || {};
    const { sql, repl } = await montarFiltro(req);
    const [{ total }] = await consultar(`SELECT COUNT(*) total FROM ${P()}_principal.xkeychat_envio x ${JUNCOES()} ${sql}`, repl);
    if (String(q.somente_total) === '1') return { total: Number(total) };
    let ordem = 'x.ID DESC';
    try {
        const o = JSON.parse(q.ordem || '[]')[0];
        if (o && ORDEM[o.campo]) ordem = `${ORDEM[o.campo]} ${String(o.ordem).toLowerCase() === 'asc' ? 'ASC' : 'DESC'}, x.ID DESC`;
    } catch (e) { /* padrão */ }
    const inicio = Math.max(0, n(q.offset));
    const limite = todas ? 100000 : Math.min(500, Math.max(1, n(q.limit) || 50));
    const linhas = await consultar(`SELECT x.ID id, x.EMPRESA_ID empresa, e.NOME_FANTASIA empresa_nome, x.ORIGEM origem, x.REGISTRO_TABELA registro_tabela, x.REGISTRO_ID registro_id,
        x.CLIENTE_ID cliente, x.FORNECEDOR_ID fornecedor, ${filtrosTela.SQL.DESTINATARIO} destinatario, x.TELEFONE telefone, x.TIPO tipo, LEFT(x.TEXTO, 300) texto,
        x.MODELO_ID modelo, x.ARQUIVO_NOME arquivo_nome, x.SITUACAO situacao, x.TENTATIVAS tentativas, ${dataHora('x.PROXIMA_TENTATIVA')} proxima_tentativa,
        x.ERRO erro, x.USUARIO_ID usuario, ${dataHora('x.DATA_CADASTRO')} data_cadastro, ${dataHora('x.DATA_ENVIO')} data_envio, ${dataHora('x.DATA_SITUACAO')} data_situacao,
        x.LOTE lote, x.CARTA_COBRANCA_ID carta, ${(await filtrosTela.temFinalizacao()) ? 'x.FINALIZACAO' : 'NULL'} finalizacao
        FROM ${P()}_principal.xkeychat_envio x ${JUNCOES()} ${sql} ORDER BY ${ordem} LIMIT ${inicio}, ${limite}`, repl);
    const data = linhas.map((l) => ({
        ...l,
        id: n(l.id), empresa: n(l.empresa), empresa_nome: l.empresa_nome || '', destinatario: texto(l.destinatario) || 'Sem nome',
        origem_nome: fila.ORIGENS[l.origem] || l.origem, situacao_nome: fila.NOMES_SITUACAO[l.situacao] || l.situacao,
        resumo: l.tipo === 'ARQUIVO' ? `Arquivo: ${texto(l.arquivo_nome)}` : (l.tipo === 'MODELO' ? `Modelo aprovado${texto(l.texto) ? `: ${texto(l.texto)}` : ''}` : texto(l.texto)),
        documento: l.registro_tabela && n(l.registro_id) ? `${{ ct_receb: 'Título', cad_nf: 'Nota', pedido: 'Pedido', orcamento: 'Orçamento', link_pagamento: 'Link', cad_clie: 'Cliente', cad_cota: 'Cotação', cad_forn: 'Fornecedor', cad_orca: 'Pedido', cad_comp: 'Pedido de compra' }[l.registro_tabela] || l.registro_tabela} ${l.registro_id}` : '',
        pode_reenviar: ['FALHA', 'CANCELADO'].includes(l.situacao), pode_cancelar: l.situacao === 'PENDENTE',
    }));
    return { total: Number(total), data };
}

module.exports.consultarEnvios = consultarEnvios;
module.exports.ErroAvancado = ErroAvancado;

module.exports.envios = async function (req, res) {
    try {
        if (!await pode(req, 'consultar')) return semPermissao(res, 'consultar os envios do MaestriaTech Chat', 'consultar');
        res.json(await consultarEnvios(req));
    } catch (erro) {
        if (erro instanceof ErroAvancado) return res.status(422).json({ message: erro.message, erros: [erro.message] });
        erroInterno(res, 'envios', erro, 'Erro ao consultar os envios do MaestriaTech Chat.');
    }
};

module.exports.filtros = async function (req, res) {
    try {
        const empresas = await consultar(`SELECT FILIAL codigo, NOME_FANTASIA nome FROM ${P()}_principal.empresas WHERE 1 = 1 ${await filiais.condicao(req, 'FILIAL')} ORDER BY FILIAL`);
        res.json(await filtrosTela.montarCatalogo(req, { empresas }));
    } catch (erro) { erroInterno(res, 'filtros', erro, 'Erro ao carregar os filtros.'); }
};

module.exports.envio = async function (req, res) {
    try {
        if (!await pode(req, 'consultar')) return semPermissao(res, 'consultar os envios do MaestriaTech Chat', 'consultar');
        const [l] = await consultar(`SELECT x.*, ${dataHora('x.DATA_CADASTRO')} cadastro, ${dataHora('x.DATA_ENVIO')} envio, ${dataHora('x.DATA_SITUACAO')} situacao_em
            FROM ${P()}_principal.xkeychat_envio x WHERE x.ID = :id ${await filiais.condicao(req, 'x.EMPRESA_ID')}`, { id: n(req.params.id) });
        if (!l) return res.status(404).json({ message: 'Envio não encontrado.' });
        let parametros = {};
        try { parametros = JSON.parse(l.PARAMETROS || '{}') || {}; } catch (e) { parametros = {}; }
        res.json({
            id: l.ID, empresa: l.EMPRESA_ID, origem: l.ORIGEM, origem_nome: fila.ORIGENS[l.ORIGEM] || l.ORIGEM, destinatario: l.DESTINATARIO, telefone: l.TELEFONE, tipo: l.TIPO,
            texto: l.TEXTO, modelo: l.MODELO_ID, parametros, arquivo_nome: l.ARQUIVO_NOME, situacao: l.SITUACAO, situacao_nome: fila.NOMES_SITUACAO[l.SITUACAO] || l.SITUACAO,
            tentativas: l.TENTATIVAS, erro: l.ERRO, data_cadastro: l.cadastro, data_envio: l.envio, data_situacao: l.situacao_em, registro_tabela: l.REGISTRO_TABELA, registro_id: l.REGISTRO_ID,
            cliente: l.CLIENTE_ID, usuario: l.USUARIO_ID, finalizacao: l.FINALIZACAO || null,
        });
    } catch (erro) { erroInterno(res, 'envio', erro, 'Erro ao consultar o envio.'); }
};

async function idsLiberados(req, ids) {
    if (!ids.length) return [];
    const linhas = await consultar(`SELECT ID id FROM ${P()}_principal.xkeychat_envio WHERE ID IN (:ids) ${await filiais.condicao(req, 'EMPRESA_ID')}`, { ids });
    return linhas.map((l) => n(l.id));
}

module.exports.reenviar = async function (req, res) {
    if (!await pode(req, 'reenviar')) return semPermissao(res, 'reenviar mensagens do MaestriaTech Chat', 'reenviar');
    try {
        const ids = lerIds(req.body);
        if (!ids.length) return res.status(422).json({ message: 'Escolha os envios a reenviar.' });
        const liberados = await idsLiberados(req, ids);
        if (liberados.length !== ids.length) return res.status(404).json({ message: 'Algum envio não existe mais ou é de empresa não liberada para você. Atualize a lista.' });
        const r = await fila.reenviar(ids);
        if (r.invalidos) {
            return res.status(409).json({ message: `Nenhum envio voltou para a fila: só os com falha ou cancelados podem ser reenviados. Desmarque: ${r.invalidos.map((i) => `${i.id} (${i.motivo})`).join(', ')}.`, invalidos: r.invalidos });
        }
        await auditoria.logDesktop(req, '5', `MaestriaTech Chat: ENVIOS REENVIADOS PELO MaestriaTech: ${ids.join(',')}`.slice(0, 1000));
        fila.processarAgora(ids);
        res.json({ message: `${ids.length} envio(s) de volta na fila.`, reenviados: r.reenviados });
    } catch (erro) { erroInterno(res, 'reenviar', erro, 'Erro ao reenviar.'); }
};

module.exports.cancelar = async function (req, res) {
    if (!await pode(req, 'reenviar')) return semPermissao(res, 'cancelar envios do MaestriaTech Chat', 'reenviar');
    try {
        const ids = lerIds(req.body);
        if (!ids.length) return res.status(422).json({ message: 'Escolha os envios a cancelar.' });
        const liberados = await idsLiberados(req, ids);
        if (liberados.length !== ids.length) return res.status(404).json({ message: 'Algum envio não existe mais ou é de empresa não liberada para você. Atualize a lista.' });
        const r = await fila.cancelar(ids);
        if (r.invalidos) {
            return res.status(409).json({ message: `Nenhum envio foi cancelado: só os que ainda estão na fila podem ser cancelados. Desmarque: ${r.invalidos.map((i) => `${i.id} (${i.motivo})`).join(', ')}.`, invalidos: r.invalidos });
        }
        await auditoria.logDesktop(req, '5', `MaestriaTech Chat: ENVIOS CANCELADOS PELO MaestriaTech: ${ids.join(',')}`.slice(0, 1000));
        res.json({ message: `${ids.length} envio(s) cancelado(s).`, cancelados: r.cancelados });
    } catch (erro) { erroInterno(res, 'cancelar', erro, 'Erro ao cancelar.'); }
};

module.exports.situacao = async function (req, res) {
    try {
        if (!await pode(req, 'consultar')) return semPermissao(res, 'consultar os envios do MaestriaTech Chat', 'consultar');
        const [ok] = await idsLiberados(req, [n(req.params.id)]);
        if (!ok) return res.status(404).json({ message: 'Envio não encontrado.' });
        const r = await fila.consultarSituacao(ok);
        res.json({ ...r, situacao_nome: fila.NOMES_SITUACAO[r.situacao] || r.situacao || '' });
    } catch (erro) {
        if (erro instanceof xkeychat.ErroXkeychat) return res.status(502).json({ message: erro.message });
        erroInterno(res, 'situacao', erro, 'Erro ao consultar a situação no MaestriaTech Chat.');
    }
};

// ------------------------------------------------------------------------------------- mensagem avulsa

const LIMITE_MENSAGEM = 500;

/**
 * POST /xkeychat/mensagem { empresa, clientes: [codigos], texto, modelo: { id, parametros }, anexos: [{ nome, tipo, base64 }], origem }
 * Mensagem para vários clientes (desktop: uFrmEnvioMensagemWhatsApp / uFrmEnvioMensagemAnexoWhatsApp), também
 * usada pelos aniversariantes. Variáveis no texto: {nome}, {apelido}, {primeiro_nome}.
 */
module.exports.mensagem = async function (req, res) {
    if (!await pode(req, 'enviar')) return semPermissao(res, 'enviar mensagens pelo MaestriaTech Chat', 'enviar');
    try {
        const b = req.body || {};
        const empresa = n(b.empresa);
        if (!empresa || !(await filiais.liberada(req, empresa))) return res.status(422).json({ message: 'Escolha a empresa que envia a mensagem.' });
        if (!(await xkeychat.ativo(empresa))) return res.status(409).json({ message: 'O MaestriaTech Chat não está ativo para esta empresa (Parâmetros > Integrações > MaestriaTech Chat).' });
        const clientes = [...new Set((Array.isArray(b.clientes) ? b.clientes : []).map((c) => n(helper.verificarDecodificarPk(c))).filter(Boolean))];
        if (!clientes.length) return res.status(422).json({ message: 'Escolha os clientes.' });
        if (clientes.length > LIMITE_MENSAGEM) return res.status(422).json({ message: `Envie para até ${LIMITE_MENSAGEM} clientes por vez.` });
        const msg = String(b.texto || '').trim();
        const modelo = b.modelo && texto(b.modelo.id) ? { id: texto(b.modelo.id), parametros: b.modelo.parametros || {} } : null;
        const anexos = (Array.isArray(b.anexos) ? b.anexos : []).slice(0, 5).map((a) => ({ nome: texto(a.nome).slice(0, 150) || 'arquivo', tipo: texto(a.tipo) || 'application/octet-stream', conteudo: Buffer.from(String(a.base64 || ''), 'base64') }))
            .filter((a) => a.conteudo.length);
        if (!msg && !modelo && !anexos.length) return res.status(422).json({ message: 'Escreva a mensagem, escolha um modelo aprovado ou anexe um arquivo.' });
        if (anexos.some((a) => a.conteudo.length > 15 * 1024 * 1024)) return res.status(422).json({ message: 'Cada anexo pode ter até 15 MB.' });
        const origem = fila.ORIGENS[b.origem] ? b.origem : 'mensagem';
        const linhas = await consultar(`SELECT CODIGO codigo, TRIM(NOME) nome, TRIM(APELIDO) apelido, TRIM(CELULAR) celular, VENDEDOR vendedor
            FROM ${P()}_publico.cad_clie WHERE CODIGO IN (:clientes)`, { clientes });
        const lista = [];
        for (const c of linhas) {
            const valores = { nome: c.nome, apelido: c.apelido || c.nome, primeiro_nome: String(c.apelido || c.nome || '').split(/\s+/)[0] };
            const t = msg.replace(/\{(nome|apelido|primeiro_nome)\}/g, (_x, k) => valores[k] || '');
            const base = { empresaId: empresa, origem, registroTabela: 'cad_clie', registroId: c.codigo, clienteId: c.codigo, destinatario: c.apelido || c.nome, telefone: c.celular, opcoes: { vendedor: n(c.vendedor) } };
            if (modelo) {
                const parametros = Object.fromEntries(Object.entries(modelo.parametros).map(([k, v]) => [k, String(v ?? '').replace(/\{(nome|apelido|primeiro_nome)\}/g, (_x, kk) => valores[kk] || '')]));
                lista.push({ ...base, modelo: { id: modelo.id, parametros }, texto: t || null, arquivo: anexos[0] });
                anexos.slice(1).forEach((a) => lista.push({ ...base, arquivo: a }));
            } else {
                if (t) lista.push({ ...base, texto: t });
                anexos.forEach((a) => lista.push({ ...base, arquivo: a }));
            }
        }
        const r = await fila.enfileirar(lista, { usuarioId: req.userId });
        const ids = r.flatMap((x) => x.ids || []);
        if (ids.length) fila.processarAgora(ids);
        const naFila = new Set(r.filter((x) => x.situacao === 'PENDENTE').map((x) => lista[x.indice].clienteId)).size;
        const falhas = r.filter((x) => x.situacao !== 'PENDENTE').map((x) => ({ cliente: lista[x.indice].clienteId, destinatario: lista[x.indice].destinatario, motivo: x.motivo, situacao: x.situacao }));
        const semCadastro = clientes.filter((c) => !linhas.some((l) => n(l.codigo) === c));
        await auditoria.logDesktop(req, '5', `MaestriaTech Chat: MENSAGEM PARA ${clientes.length} CLIENTE(S) PELO MaestriaTech (${naFila} NA FILA)`.slice(0, 1000));
        res.status(naFila ? 200 : 422).json({
            message: `${naFila} cliente(s) na fila de envio.${falhas.length ? ` ${new Set(falhas.map((f) => f.cliente)).size} não receberão (veja o motivo).` : ''}`,
            na_fila: naFila, falhas: [...falhas, ...semCadastro.map((c) => ({ cliente: c, motivo: 'Cliente não encontrado.' }))],
        });
    } catch (erro) { erroInterno(res, 'mensagem', erro, 'Erro ao enviar a mensagem.'); }
};

module.exports._interno = { PERMISSOES, pode, semPermissao, empresaLiberada, CAMINHO };
