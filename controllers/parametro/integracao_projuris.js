const { QueryTypes } = require('sequelize');
const db_principal = require('../../databases/sq_principal');
const Empresa = require('../../models/parametro/empresa');
const helper = require('../../utils/helper.util');
const auditoria = require('../../utils/auditoria');
const notificacao = require('../../utils/notificacao');
const bancoEmpresa = require('../../utils/banco_empresa');
const filiais = require('../../utils/filiais_usuario');
const http = require('../../services/financeiro/projuris/cliente_http');
const fila = require('../../services/financeiro/projuris/fila');
const sinc = require('../../services/financeiro/projuris/sincronizacao');
const cronProjuris = require('../../services/financeiro/projuris/cron');
const c = require('../../services/financeiro/projuris/conversao');
const projurisCampo = require('../../utils/projuris_campo');

/*
 * Parâmetros e Configurações > Integrações > ProJuris (no desktop: Supervisor > Cadastro/parâmetros de empresas >
 * Integrações > ProJuris e o painel ProJuris de Integrações SAX). Tabela do desktop: ${DB_PREFIX}_principal.integracao_projuris.
 *
 *   GET  /empresa/:id/integracao_projuris                configuração (client ID, client secret, usuário e senha nunca voltam)
 *   PUT  /empresa/:id/integracao_projuris                grava (segredos vazios mantêm os atuais)            1014.03 / 315.03
 *   POST /empresa/:id/integracao_projuris/testar         autentica e consulta usuários/contas no ProJuris   1014.06 / 315.03
 *   POST /empresa/:id/integracao_projuris/sincronizar    "Sincronizar agora" em segundo plano (aviso no sino) 433.106 (clientes) / 433.107
 *   GET  /projuris/titulos_erro                          títulos que a importação não gravou (motivo)
 *   POST /projuris/titulos_erro/reprocessar              tenta importar de novo os escolhidos                433.107
 *   GET  /projuris/diferencas                            diferenças da conferência SAX × ProJuris
 *   PUT  /projuris/diferencas/confirmar                  marca como conferidas (nada é excluído)             433.107
 *   GET  /projuris/cadastros/:tipo                       busca no ProJuris (contas, planos, usuarios, unidades, tipos_pagamento)
 *   GET  /projuris/ativa                                 alguma empresa liberada tem a integração ligada (campo dos cadastros)
 */

const PERMISSOES = {
    consultar: ['1014.01', '315.01'],
    alterar: ['1014.03', '315.03'],
    testar: ['1014.06', '315.03'],
    clientes: ['433.106'],
    titulos: ['433.107'],
};
const CAMINHO_1014 = 'Cadastros &gt; Colaboradores &gt; Busque o Vendedor &gt; Coluna de Ações &gt; Permissões de Acesso &gt; Aba Venda e Faturamento &gt; Supervisor &gt; 1014 - Parâmetros das integrações';
const CAMINHO_433 = 'Cadastros &gt; Colaboradores &gt; Busque o Vendedor &gt; Coluna de Ações &gt; Permissões de Acesso &gt; Aba Venda e Faturamento &gt; Configurações &gt; 433 - Integrações MaestriaTech';
const FUNCOES = {
    consultar: `${CAMINHO_1014} &gt; Marcar Consultar (1014.01)`, alterar: `${CAMINHO_1014} &gt; Marcar Alterar (1014.03)`,
    testar: `${CAMINHO_1014} &gt; Marcar Testar conexão (1014.06)`, clientes: `${CAMINHO_433} &gt; Marcar Sincronizar Clientes ProJuris (433.106)`,
    titulos: `${CAMINHO_433} &gt; Marcar Sincronizar Contas a Receber ProJuris (433.107)`,
};

const P = () => bancoEmpresa.prefixo();
const texto = (v) => String(v ?? '').trim();
const NAO_LIBERADA = 'Empresa não encontrada ou não liberada para você (Cadastros > Colaboradores > Liberação de filial).';
const LOG = {
    tabela: 'integracao_projuris', entidade: 'Integração ProJuris',
    rotulos: { ativo: 'Integração ativa', automatica: 'Integração automática (desktop)', client_id: 'Client ID', client_secret: 'Client secret', usuario: 'Usuário', senha: 'Senha' },
};

async function temPermissao(req, tipo) {
    for (const codigo of PERMISSOES[tipo]) if (await helper.verificarPermissao(codigo, req.userId)) return true;
    return false;
}
function semPermissao(res, acao, tipo) {
    return res.status(403).json({
        message: `Você não tem permissão para ${acao}.<br><br><b>Solicite a um supervisor a liberação no caminho:</b><br><small>${FUNCOES[tipo]}</small>`,
        permissao: PERMISSOES[tipo][0],
    });
}
async function empresaExiste(id, req) {
    if (!/^\d+$/.test(String(id))) return false;
    if (req && !(await filiais.liberada(req, Number(id)))) return false;
    return !!(await Empresa.findOne({ where: { codigo: Number(id) }, attributes: ['codigo'] }));
}

async function contagens(empresaId) {
    const um = async (sql) => { try { const [l] = await db_principal.query(sql, { type: QueryTypes.SELECT, replacements: { empresa: Number(empresaId) } }); return Number(l && l.qtd) || 0; } catch (e) { return null; } };
    return {
        pendencias: await um(`SELECT COUNT(*) qtd FROM ${P()}_principal.pendencias_integracao WHERE API = 'PROJURIS' AND EMPRESA_ID = :empresa`),
        pendencias_com_erro: await um(`SELECT COUNT(*) qtd FROM ${P()}_principal.pendencias_integracao WHERE API = 'PROJURIS' AND EMPRESA_ID = :empresa AND IFNULL(RESULTADO, '') <> ''`),
        titulos_erro: await um(`SELECT COUNT(*) qtd FROM ${P()}_financeiro.projuris_titulo_erro WHERE SITUACAO = 'P' AND EMPRESA_ID = :empresa`),
        diferencas: await um(`SELECT COUNT(*) qtd FROM ${P()}_financeiro.projuris_diferenca WHERE SITUACAO = 'P' AND EMPRESA_ID = :empresa`),
        titulos_ligados: await um(`SELECT COUNT(*) qtd FROM ${P()}_financeiro.ct_receb_projuris p JOIN ${P()}_financeiro.ct_receb c ON c.CODIGO = p.CONTA_RECEBER_ID WHERE c.FILIAL = :empresa`),
    };
}

async function rotinas(empresaId) {
    const saida = {};
    for (const tipo of sinc.TIPOS) {
        try { saida[tipo.toLowerCase()] = await sinc.controle(empresaId, tipo); } catch (e) { saida[tipo.toLowerCase()] = null; }
    }
    return saida;
}

/** Dados da tela (sem segredos). */
async function paraTela(empresaId) {
    const l = await http.linhaDaEmpresa(empresaId);
    const base = {
        empresa_id: Number(empresaId), configurado: !!l,
        ambiente: {
            chamadas_liberadas: http.chamadaPermitida(http.urlApi()), rotina_agendada: cronProjuris.ligado(),
            endereco: http.urlApi().replace(/^https?:\/\//, ''), producao: http.urlApi() === http.URL_API_PADRAO,
        },
    };
    if (!l) return { ...base, ativo: 'N', automatica: 'N', possui_client_id: false, possui_client_secret: false, possui_usuario: false, possui_senha: false };
    return {
        ...base,
        ativo: l.INTEGRACAO_ATIVA === 'S' ? 'S' : 'N',
        automatica: l.INTEGRACAO_AUTOMATICA === 'S' ? 'S' : 'N',
        possui_client_id: texto(l.CLIENT_ID) !== '',
        possui_client_secret: texto(l.CLIENT_SECRET) !== '',
        possui_usuario: texto(l.USERNAME) !== '',
        possui_senha: texto(l.PASSWORD) !== '',
        ultima_atualizacao_clientes: l.DATA_ULTIMA_ATUALIZACAO_CLIENTE || null,
    };
}

const paraLog = (t, trocados = {}) => (t ? {
    ativo: t.ativo, automatica: t.automatica,
    client_id: trocados.client_id || (t.possui_client_id ? 'configurado' : ''),
    client_secret: trocados.client_secret || (t.possui_client_secret ? 'configurado' : ''),
    usuario: trocados.usuario || (t.possui_usuario ? 'configurado' : ''),
    senha: trocados.senha || (t.possui_senha ? 'configurada' : ''),
} : null);

module.exports.obter = async function (req, res) {
    try {
        if (!await temPermissao(req, 'consultar')) return semPermissao(res, 'consultar a integração com o ProJuris', 'consultar');
        if (!await empresaExiste(req.params.id, req)) return res.status(404).json({ message: NAO_LIBERADA });
        const dados = await paraTela(req.params.id);
        res.json({ ...dados, contagens: await contagens(req.params.id), rotinas: await rotinas(req.params.id) });
    } catch (erro) {
        console.error('Erro em integracao_projuris.obter:', erro);
        res.status(500).json({ message: 'Erro ao consultar a integração com o ProJuris.' });
    }
};

const SEGREDOS = [['client_id', 'CLIENT_ID', 'Client ID'], ['client_secret', 'CLIENT_SECRET', 'Client secret'], ['usuario', 'USERNAME', 'Usuário'], ['senha', 'PASSWORD', 'Senha']];

module.exports.salvar = async function (req, res) {
    if (!await temPermissao(req, 'alterar')) return semPermissao(res, 'alterar a integração com o ProJuris', 'alterar');
    const empresaId = req.params.id;
    try {
        if (!await empresaExiste(empresaId, req)) return res.status(404).json({ message: NAO_LIBERADA });
        const b = req.body || {};
        const antes = await paraTela(empresaId);
        const ativo = (b.ativo !== undefined ? texto(b.ativo) : antes.ativo) === 'S' ? 'S' : 'N';
        const automatica = (b.automatica !== undefined ? texto(b.automatica) : antes.automatica) === 'S' ? 'S' : 'N';
        const novos = {};
        const problemas = [];
        for (const [campo, , rotulo] of SEGREDOS) {
            const v = texto(b[campo]);
            if (v.length > 500) problemas.push(`${rotulo} aceita no máximo 500 caracteres`);
            if (v) novos[campo] = v;
        }
        if (ativo === 'S') {
            const falta = SEGREDOS.filter(([campo]) => !novos[campo] && !antes[`possui_${campo}`]).map(([, , r]) => r);
            if (falta.length) problemas.push(`Para ligar, informe: ${falta.join(', ')}`);
        }
        if (problemas.length) return res.status(422).json({ message: `Revise os campos: ${problemas.join('; ')}.`, campos: problemas });

        const sets = ['INTEGRACAO_ATIVA = :ativo', 'INTEGRACAO_AUTOMATICA = :automatica'];
        const repl = { ativo, automatica, empresa: Number(empresaId) };
        for (const [campo, coluna] of SEGREDOS) if (novos[campo]) { sets.push(`${coluna} = :${campo}`); repl[campo] = novos[campo]; }
        // Acesso trocado: o token antigo deixa de valer
        if (Object.keys(novos).length) sets.push('ACCESS_TOKEN = NULL, VALIDADE_ACCESS_TOKEN = NULL');
        const linha = await http.linhaDaEmpresa(empresaId);
        if (linha) {
            await db_principal.query(`UPDATE ${P()}_principal.integracao_projuris SET ${sets.join(', ')} WHERE ID = :id`, { type: QueryTypes.UPDATE, replacements: { ...repl, id: linha.ID } });
        } else {
            await db_principal.query(`INSERT INTO ${P()}_principal.integracao_projuris (EMPRESA_ID, INTEGRACAO_ATIVA, INTEGRACAO_AUTOMATICA, CLIENT_ID, CLIENT_SECRET, USERNAME, PASSWORD)
				VALUES (:empresa, :ativo, :automatica, :client_id, :client_secret, :usuario, :senha)`, {
                type: QueryTypes.INSERT, replacements: { client_id: null, client_secret: null, usuario: null, senha: null, ...repl },
            });
        }
        fila.limparCache();
        const depois = await paraTela(empresaId);
        const trocados = Object.fromEntries(Object.keys(novos).map((k) => [k, antes[`possui_${k}`] ? 'alterado' : 'configurado']));
        await auditoria.registrar(req, { ...LOG, registroId: Number(empresaId), acao: linha ? 'A' : 'I', descricao: `empresa ${empresaId}`, antes: linha ? paraLog(antes) : null, depois: paraLog(depois, trocados) });
        if (ativo === 'S') {
            await require('./integracoes').registrarAtivacao(req, Number(empresaId), 'projuris').catch((e) => console.error('ProJuris: falha ao registrar a ativação na loja:', e.message));
        }
        res.json({ message: 'Integração com o ProJuris salva.', data: depois });
    } catch (erro) {
        console.error('Erro em integracao_projuris.salvar:', erro);
        res.status(500).json({ message: 'Erro ao salvar a integração com o ProJuris.' });
    }
};

/** Testa com o que está na tela (campos vazios usam os gravados). Só consultas. */
module.exports.testar = async function (req, res) {
    if (!await temPermissao(req, 'testar')) return semPermissao(res, 'testar a integração com o ProJuris', 'testar');
    const empresaId = req.params.id;
    try {
        if (!await empresaExiste(empresaId, req)) return res.status(404).json({ message: NAO_LIBERADA });
        const gravada = (await http.configuracao(empresaId)) || { id: 0, empresaId: Number(empresaId) };
        const b = req.body || {};
        const conf = {
            ...gravada, conta: `teste-${empresaId}`,
            clientId: texto(b.client_id) || gravada.clientId || '', clientSecret: texto(b.client_secret) || gravada.clientSecret || '',
            usuario: texto(b.usuario) || gravada.usuario || '', senha: texto(b.senha) || gravada.senha || '',
        };
        const outro = ['client_id', 'client_secret', 'usuario', 'senha'].some((k) => texto(b[k]));
        if (!http.acessoCompleto(conf)) return res.json({ ok: false, etapa: 'acesso', motivo: 'Informe client ID, client secret, usuário e senha do ProJuris.' });
        if (!http.chamadaPermitida(http.urlApi())) {
            return res.json({ ok: false, etapa: 'servidor', motivo: 'As chamadas ao ProJuris estão desligadas neste servidor da API (liberação feita pelo suporte da MaestriaTech).' });
        }
        // Acesso digitado na tela: token só em memória (não grava o token de um acesso ainda não salvo)
        if (outro || !gravada.id) conf.id = 0;
        try {
            if (conf.id) await http.token(conf, { forcar: true });
            else conf._token = await autenticarSemGravar(conf);
        } catch (erro) {
            return res.json({ ok: false, etapa: 'autenticacao', motivo: `${erro.message}.` });
        }
        const resultado = { ok: true, usuarios: 0, contas: 0, avisos: [] };
        try {
            const u = await http.chamar(conf, '/adv-service/usuario/consulta', { query: { pagina: 0, 'quan-registros': 1, 'executar-contagem': 'true' } });
            resultado.usuarios = Number(u && u.totalRegistros) || (u && u.usuarioConsultaResultadoWs ? u.usuarioConsultaResultadoWs.length : 0);
            const ct = await http.chamar(conf, '/adv-service/financeiro/conta/consulta', { query: { pagina: 0, 'quan-registros': 1, 'executar-contagem': 'true' } });
            resultado.contas = Number(ct && ct.totalRegistros) || (ct && ct.contaConsultaResultadoWs ? ct.contaConsultaResultadoWs.length : 0);
        } catch (erro) {
            return res.json({ ...resultado, ok: false, etapa: 'consulta', motivo: `Autenticado, mas a consulta falhou: ${erro.message}.` });
        }
        res.json(resultado);
    } catch (erro) {
        console.error('Erro em integracao_projuris.testar:', erro);
        res.status(500).json({ message: 'Erro ao testar a integração com o ProJuris.' });
    }
};

/** Autentica sem gravar o token (teste com acesso ainda não salvo). */
async function autenticarSemGravar(conf) {
    const fetch = require('node-fetch');
    const url = http.urlAuth();
    const corpo = new URLSearchParams({ grant_type: 'password', client_id: conf.clientId, client_secret: conf.clientSecret, username: conf.usuario, password: conf.senha });
    let r;
    try {
        r = await fetch(url, { method: 'POST', body: corpo.toString(), timeout: 60000, headers: { 'Content-Type': 'application/x-www-form-urlencoded', Accept: 'application/json' } });
    } catch (erro) {
        throw new http.ErroProJuris(`não foi possível conectar à autenticação do ProJuris (${erro.code || erro.message})`);
    }
    const dados = await r.json().catch(() => null);
    if (!r.ok || !dados || !dados.access_token) throw new http.ErroProJuris(`o ProJuris recusou o acesso (${r.status}). Confira client ID, client secret, usuário e senha`, r.status);
    return dados.access_token;
}

/** "Sincronizar agora": roda em segundo plano e avisa no sino quando terminar. */
module.exports.sincronizar = async function (req, res) {
    const empresaId = req.params.id;
    try {
        if (!await empresaExiste(empresaId, req)) return res.status(404).json({ message: NAO_LIBERADA });
        const pedidos = (Array.isArray(req.body && req.body.tipos) ? req.body.tipos : ['UNIDADES', 'CLIENTES', 'TITULOS', 'CONFERENCIA']).map((t) => texto(t).toUpperCase());
        const tipos = sinc.TIPOS.filter((t) => pedidos.includes(t));
        if (!tipos.length) return res.status(422).json({ message: 'Escolha o que sincronizar: unidades, clientes, títulos ou conferência.' });
        if (tipos.includes('CLIENTES') && !await temPermissao(req, 'clientes')) return semPermissao(res, 'sincronizar os clientes do ProJuris', 'clientes');
        if (tipos.some((t) => t !== 'CLIENTES') && !await temPermissao(req, 'titulos')) return semPermissao(res, 'sincronizar o contas a receber do ProJuris', 'titulos');
        const b = req.body || {};
        const periodo = b.de || b.ate ? { de: texto(b.de).slice(0, 10), ate: texto(b.ate).slice(0, 10) } : null;
        if (periodo && (!/^\d{4}-\d{2}-\d{2}$/.test(periodo.de) || !/^\d{4}-\d{2}-\d{2}$/.test(periodo.ate) || periodo.de > periodo.ate)) {
            return res.status(422).json({ message: 'Período inválido: informe a data inicial e a final (emissão no ProJuris).' });
        }
        const conf = await http.configuracao(empresaId);
        if (!conf || !conf.ativo) return res.status(409).json({ message: 'Ligue a integração com o ProJuris desta empresa antes de sincronizar.' });
        if (!http.acessoCompleto(conf)) return res.status(409).json({ message: 'Configure o acesso ao ProJuris (client ID, client secret, usuário e senha) antes de sincronizar.' });
        if (!http.chamadaPermitida(http.urlApi())) return res.status(409).json({ message: 'As chamadas ao ProJuris estão desligadas neste servidor da API (liberação feita pelo suporte da MaestriaTech).' });

        const usuario = Number(req.userId) || 0;
        const reqFundo = { userId: req.userId, headers: req.headers || {}, ip: req.ip, origemAuditoria: 'MaestriaTech PROJURIS' };
        // Segue no contexto da requisição (empresa/banco do cliente) depois da resposta
        const tarefa = new Promise((ok, falha) => setImmediate(() => sinc.rodar(conf, { tipos, req: reqFundo, periodo, avisarErros: false }).then(ok, falha)));
        tarefa.then(async (r) => {
            if (!usuario) return;
            if (r && r.ocupado) {
                await notificacao.criar(usuario, { tipo: 'PROJURIS', titulo: 'ProJuris: sincronização já em andamento', mensagem: 'Outra sincronização com o ProJuris está rodando. Tente de novo em alguns minutos.', link: 'param/integracoes/projuris', situacao: 'E' });
                return;
            }
            const partes = Object.entries(r || {}).map(([t, x]) => `${t.toLowerCase()}: ${x.erro ? `falhou (${x.erro})` : resumo(t, x)}`);
            const comErro = Object.values(r || {}).some((x) => x.erro || (Number(x.erros) > 0) || (Array.isArray(x.erros) && x.erros.length));
            await notificacao.criar(usuario, {
                tipo: 'PROJURIS', titulo: comErro ? 'ProJuris: sincronização concluída com pendências' : 'ProJuris: sincronização concluída',
                mensagem: partes.join('\n'), link: 'param/integracoes/projuris', situacao: comErro ? 'E' : 'C',
            });
        }).catch((erro) => console.error('[projuris] sincronizar agora:', erro));
        res.status(202).json({ message: 'Sincronização iniciada. Você recebe um aviso no sino quando terminar.' });
    } catch (erro) {
        console.error('Erro em integracao_projuris.sincronizar:', erro);
        res.status(500).json({ message: 'Erro ao iniciar a sincronização com o ProJuris.' });
    }
};

function resumo(tipo, x) {
    if (tipo === 'UNIDADES') return `${x.centros} centro(s) de custo, ${x.projetos} projeto(s), ${x.atividades} atividade(s) (${x.incluidos} novo(s), ${x.alterados} alterado(s))`;
    if (tipo === 'CLIENTES') return `${x.lidos} pessoa(s) lida(s), ${x.incluidos} cliente(s) novo(s), ${x.alterados} atualizado(s)${x.erros.length ? `, ${x.erros.length} com erro` : ''}${x.terminou ? '' : ' (continua na próxima rodada)'}`;
    if (tipo === 'TITULOS') return `${x.lidos} título(s) de ${x.de.split('-').reverse().join('/')} a ${x.ate.split('-').reverse().join('/')}: ${x.importados} importado(s), ${x.ligados} ligado(s) a restante de baixa parcial, ${x.erros} com erro`;
    return `${x.conferidos} título(s) conferido(s), ${x.diferencas} diferença(s)`;
}

// ------------------------------------------------------------------------------------------- listas

const paginacao = (q) => ({ inicio: Math.max(0, Number(q.start ?? q.offset) || 0), limite: Math.min(500, Math.max(1, Number(q.length ?? q.limit) || 50)) });

async function filtroEmpresas(req, coluna) {
    const lista = await filiais.permitidas(req);
    const empresa = Number(req.query.empresa) || 0;
    if (empresa) {
        if (lista !== null && !lista.includes(empresa)) return ' AND 1 = 0';
        return ` AND ${coluna} = ${empresa}`;
    }
    return filiais.condicao(req, coluna);
}

module.exports.titulosErro = async function (req, res) {
    try {
        if (!await temPermissao(req, 'titulos') && !await temPermissao(req, 'consultar')) return semPermissao(res, 'consultar os títulos do ProJuris com erro', 'titulos');
        const q = req.query || {};
        const { inicio, limite } = paginacao(q);
        const situacao = ['P', 'R'].includes(texto(q.situacao).toUpperCase()) ? texto(q.situacao).toUpperCase() : 'P';
        const busca = texto(q.busca);
        const onde = `WHERE e.SITUACAO = :situacao ${await filtroEmpresas(req, 'e.EMPRESA_ID')}
			${busca ? 'AND (e.IDENTIFICADOR LIKE :busca OR e.MOTIVO LIKE :busca OR CAST(e.PROJURIS_ID AS CHAR) = :exato)' : ''}`;
        const repl = { situacao, busca: `%${busca}%`, exato: busca };
        const [{ total }] = await db_principal.query(`SELECT COUNT(*) total FROM ${P()}_financeiro.projuris_titulo_erro e ${onde}`, { type: QueryTypes.SELECT, replacements: repl });
        const linhas = await db_principal.query(`SELECT e.ID id, e.EMPRESA_ID empresa, e.PROJURIS_ID projuris_id, e.PARCELA_PROJURIS_ID parcela_id, e.IDENTIFICADOR identificador,
			e.VALOR valor, DATE_FORMAT(e.VENCIMENTO, '%Y-%m-%d') vencimento, e.MOTIVO motivo, e.TENTATIVAS tentativas,
			DATE_FORMAT(e.PRIMEIRA_OCORRENCIA, '%Y-%m-%d %H:%i') primeira, DATE_FORMAT(e.ULTIMA_OCORRENCIA, '%Y-%m-%d %H:%i') ultima, e.SITUACAO situacao
			FROM ${P()}_financeiro.projuris_titulo_erro e ${onde} ORDER BY e.ULTIMA_OCORRENCIA DESC, e.ID DESC LIMIT ${inicio}, ${limite}`, { type: QueryTypes.SELECT, replacements: repl });
        res.json({ total: Number(total), data: linhas });
    } catch (erro) {
        console.error('Erro em integracao_projuris.titulosErro:', erro);
        res.status(500).json({ message: 'Erro ao consultar os títulos do ProJuris com erro.' });
    }
};

module.exports.reprocessarTitulos = async function (req, res) {
    if (!await temPermissao(req, 'titulos')) return semPermissao(res, 'importar títulos do ProJuris', 'titulos');
    try {
        const ids = (Array.isArray(req.body && req.body.ids) ? req.body.ids : []).map(Number).filter((n) => n > 0).slice(0, 50);
        if (!ids.length) return res.status(422).json({ message: 'Escolha os títulos (até 50 por vez).' });
        const linhas = await db_principal.query(`SELECT e.ID id, e.EMPRESA_ID empresa, e.PROJURIS_ID projuris_id FROM ${P()}_financeiro.projuris_titulo_erro e
			WHERE e.ID IN (:ids) ${await filiais.condicao(req, 'e.EMPRESA_ID')}`, { type: QueryTypes.SELECT, replacements: { ids } });
        if (!linhas.length) return res.status(404).json({ message: 'Títulos não encontrados ou de empresa não liberada para você.' });
        const r = { importados: 0, ligados: 0, ja: 0, erros: 0 };
        const reqLog = { ...req, origemAuditoria: 'MaestriaTech PROJURIS' };
        const feitos = new Set();
        for (const l of linhas) {
            const conf = await http.configuracao(l.empresa);
            if (!conf || !conf.ativo) { r.erros += 1; continue; }
            if (feitos.has(l.projuris_id)) continue;
            feitos.add(l.projuris_id);
            const x = await sinc.importarReceita(conf, l.projuris_id, { req: reqLog });
            Object.keys(r).forEach((k) => { r[k] += x[k]; });
        }
        res.json({ message: `${r.importados} título(s) importado(s), ${r.ligados} ligado(s), ${r.ja} já existia(m), ${r.erros} ainda com erro.`, ...r });
    } catch (erro) {
        if (erro instanceof http.ErroProJuris) return res.status(502).json({ message: `ProJuris: ${erro.message}.` });
        console.error('Erro em integracao_projuris.reprocessarTitulos:', erro);
        res.status(500).json({ message: 'Erro ao importar os títulos do ProJuris.' });
    }
};

const TIPOS_DIFERENCA = {
    NAO_ENCONTRADO: 'Título não existe mais no ProJuris', PARCELA_REMOVIDA: 'Parcela não existe mais no ProJuris', BAIXADO_PROJURIS: 'Baixado no ProJuris e aberto no MaestriaTech',
    VALOR: 'Valor diferente', VENCIMENTO: 'Vencimento diferente',
};

module.exports.diferencas = async function (req, res) {
    try {
        if (!await temPermissao(req, 'titulos') && !await temPermissao(req, 'consultar')) return semPermissao(res, 'consultar as diferenças com o ProJuris', 'titulos');
        const q = req.query || {};
        const { inicio, limite } = paginacao(q);
        const situacao = ['P', 'C', 'R'].includes(texto(q.situacao).toUpperCase()) ? texto(q.situacao).toUpperCase() : 'P';
        const tipo = Object.keys(TIPOS_DIFERENCA).includes(texto(q.tipo)) ? texto(q.tipo) : '';
        const onde = `WHERE d.SITUACAO = :situacao ${tipo ? 'AND d.TIPO = :tipo' : ''} ${await filtroEmpresas(req, 'd.EMPRESA_ID')}`;
        const repl = { situacao, tipo };
        const [{ total }] = await db_principal.query(`SELECT COUNT(*) total FROM ${P()}_financeiro.projuris_diferenca d ${onde}`, { type: QueryTypes.SELECT, replacements: repl });
        const linhas = await db_principal.query(`SELECT d.ID id, d.EMPRESA_ID empresa, d.CONTA_RECEBER_ID titulo, TRIM(cr.DOCUMENTO) documento, cr.CLIENTE cliente,
			IFNULL(NULLIF(TRIM(cl.APELIDO), ''), cl.NOME) cliente_nome, d.PROJURIS_ID projuris_id, d.PARCELA_PROJURIS_ID parcela_id, d.TIPO tipo,
			d.VALOR_SAX valor_sax, d.VALOR_PROJURIS valor_projuris, DATE_FORMAT(d.VENCIMENTO_SAX, '%Y-%m-%d') vencimento_sax,
			DATE_FORMAT(d.VENCIMENTO_PROJURIS, '%Y-%m-%d') vencimento_projuris, d.DETALHE detalhe, d.SITUACAO situacao,
			DATE_FORMAT(d.DETECTADA_EM, '%Y-%m-%d %H:%i') detectada_em, DATE_FORMAT(d.CONFIRMADA_EM, '%Y-%m-%d %H:%i') confirmada_em, d.OBSERVACAO observacao
			FROM ${P()}_financeiro.projuris_diferenca d
			LEFT JOIN ${P()}_financeiro.ct_receb cr ON cr.CODIGO = d.CONTA_RECEBER_ID
			LEFT JOIN ${P()}_publico.cad_clie cl ON cl.CODIGO = cr.CLIENTE
			${onde} ORDER BY d.DETECTADA_EM DESC, d.ID DESC LIMIT ${inicio}, ${limite}`, { type: QueryTypes.SELECT, replacements: repl });
        res.json({ total: Number(total), data: linhas.map((l) => ({ ...l, tipo_nome: TIPOS_DIFERENCA[l.tipo] || l.tipo })) });
    } catch (erro) {
        console.error('Erro em integracao_projuris.diferencas:', erro);
        res.status(500).json({ message: 'Erro ao consultar as diferenças com o ProJuris.' });
    }
};

module.exports.confirmarDiferencas = async function (req, res) {
    if (!await temPermissao(req, 'titulos')) return semPermissao(res, 'confirmar as diferenças com o ProJuris', 'titulos');
    try {
        const ids = (Array.isArray(req.body && req.body.ids) ? req.body.ids : []).map(Number).filter((n) => n > 0);
        const observacao = texto(req.body && req.body.observacao).slice(0, 500);
        if (!ids.length) return res.status(422).json({ message: 'Escolha as diferenças a confirmar.' });
        const linhas = await db_principal.query(`SELECT d.ID id, d.CONTA_RECEBER_ID titulo, d.TIPO tipo, d.SITUACAO situacao, d.OBSERVACAO observacao
			FROM ${P()}_financeiro.projuris_diferenca d WHERE d.ID IN (:ids) ${await filiais.condicao(req, 'd.EMPRESA_ID')}`, { type: QueryTypes.SELECT, replacements: { ids } });
        if (linhas.length !== ids.length) return res.status(404).json({ message: 'Alguma diferença não foi encontrada ou é de empresa não liberada para você.' });
        await db_principal.query(`UPDATE ${P()}_financeiro.projuris_diferenca SET SITUACAO = 'C', CONFIRMADA_EM = NOW(), CONFIRMADA_POR = :usuario, OBSERVACAO = :obs WHERE ID IN (:ids)`,
            { type: QueryTypes.UPDATE, replacements: { usuario: Number(req.userId) || null, obs: observacao, ids } });
        for (const l of linhas) {
            await auditoria.registrar(req, {
                tabela: 'projuris_diferenca', entidade: 'Diferença ProJuris', registroId: l.id, acao: 'A', descricao: `título ${l.titulo}, ${TIPOS_DIFERENCA[l.tipo] || l.tipo}`,
                antes: { situacao: l.situacao === 'P' ? 'A conferir' : l.situacao, observacao: l.observacao }, depois: { situacao: 'Confirmada', observacao },
                rotulos: { situacao: 'Situação', observacao: 'Observação' },
            });
        }
        res.json({ message: `${linhas.length} diferença(s) confirmada(s). Nada foi alterado nos títulos: ajuste-os no contas a receber, se for o caso.` });
    } catch (erro) {
        console.error('Erro em integracao_projuris.confirmarDiferencas:', erro);
        res.status(500).json({ message: 'Erro ao confirmar as diferenças.' });
    }
};

// ------------------------------------------------------------------------------------------- busca no ProJuris (cadastros)

const CADASTROS = {
    contas: { caminho: '/adv-service/financeiro/conta/consulta', lista: 'contaConsultaResultadoWs', codigo: 'codigoConta', nome: 'nomeConta' },
    planos: { caminho: '/adv-service/financeiro/plano-conta/consulta', lista: 'planoContaConsultaResultadoWs', codigo: 'codigoPlanoConta', nome: 'nomePlanoConta', detalhe: 'nomePlanoContaArvore' },
    usuarios: { caminho: '/adv-service/usuario/consulta', lista: 'usuarioConsultaResultadoWs', codigo: 'codigoUsuario', nome: 'nomeUsuario', detalhe: 'login' },
};
const cacheCadastros = bancoEmpresa.porEmpresa(() => new Map());

/** Lista do ProJuris para os campos "Código ProJuris" dos cadastros (todas as páginas; guardada por 10 minutos). */
module.exports.cadastros = async function (req, res) {
    try {
        const tipo = texto(req.params.tipo);
        const busca = c.semAcento(texto(req.query.busca ?? req.query.texto)).toLowerCase(); // texto: modal de busca padrão do SAX Web
        if (tipo === 'tipos_pagamento') {
            const nomes = { CHEQUE: 'Cheque', BOLETO: 'Boleto', DUPLICATA: 'Duplicata', TRANSFERENCIA: 'Transferência', CARTAO: 'Cartão de crédito', OUTROS: 'Outros', DINHEIRO: 'Dinheiro',
                DEBITO_EM_CONTA: 'Débito em conta', DEPOSITO_BANCARIO: 'Depósito bancário', PIX: 'Pix', CARTAO_DEBITO: 'Cartão de débito' };
            const data = c.TIPOS_PAGAMENTO.map((k) => ({ codigo: k, nome: nomes[k] })).filter((x) => !busca || c.semAcento(x.nome).toLowerCase().includes(busca) || x.codigo.toLowerCase().includes(busca));
            return res.json({ total: data.length, data });
        }
        if (!CADASTROS[tipo] && tipo !== 'unidades') return res.status(404).json({ message: 'Lista do ProJuris desconhecida.' });
        let empresaId = Number(req.query.empresa) || 0;
        if (!empresaId) {
            const ativas = await http.empresasAtivas();
            const permitidas = await filiais.permitidas(req);
            const a = ativas.find((x) => permitidas === null || permitidas.includes(x.empresaId));
            empresaId = a ? a.empresaId : 0;
        }
        if (!empresaId || !(await filiais.liberada(req, empresaId))) return res.status(409).json({ message: 'Nenhuma empresa liberada para você tem a integração com o ProJuris ligada.' });
        const conf = await http.configuracao(empresaId);
        if (!conf || !conf.ativo) return res.status(409).json({ message: 'A integração com o ProJuris está desligada nesta empresa.' });
        const cache = cacheCadastros();
        const chave = `${empresaId}:${tipo}`;
        if (!cache.has(chave) || cache.get(chave).ate < Date.now()) {
            let itens;
            if (tipo === 'unidades') {
                const dados = await http.chamar(conf, '/adv-service/unidade-organizacional/todos/arvore');
                itens = [];
                const andar = (nos, nivel, caminho) => (nos || []).forEach((n) => {
                    if (nivel > 0) itens.push({ codigo: String(n.chave), nome: texto(n.valor), detalhe: caminho.join(' > '), nivel });
                    andar(n.nodeWs, nivel + 1, nivel > 0 ? [...caminho, texto(n.valor)] : caminho);
                });
                andar(dados && dados.nodeWs, 0, []);
            } else {
                const def = CADASTROS[tipo];
                const lista = await http.paginar(conf, def.caminho, { metodo: 'GET', chave: def.lista });
                itens = lista.map((x) => ({ codigo: String(x[def.codigo]), nome: texto(x[def.nome]), detalhe: def.detalhe ? texto(x[def.detalhe]) : '' }));
            }
            cache.set(chave, { ate: Date.now() + 10 * 60000, itens });
        }
        let data = cache.get(chave).itens;
        const nivel = Number(req.query.nivel) || 0;
        if (nivel) data = data.filter((x) => x.nivel === nivel);
        if (busca) data = data.filter((x) => c.semAcento(`${x.nome} ${x.detalhe} ${x.codigo}`).toLowerCase().includes(busca));
        const { inicio, limite } = paginacao(req.query);
        res.json({ total: data.length, data: data.slice(inicio, inicio + limite) });
    } catch (erro) {
        if (erro instanceof http.ErroProJuris) return res.status(502).json({ message: `Não foi possível buscar a lista no ProJuris: ${erro.message}.` });
        console.error('Erro em integracao_projuris.cadastros:', erro);
        res.status(500).json({ message: 'Erro ao buscar a lista no ProJuris.' });
    }
};

/** GET /projuris/ativa — alguma empresa liberada ao usuário tem a integração ligada (campo "Código no ProJuris" dos cadastros). */
module.exports.ativa = async function (req, res) {
    try {
        res.json({ ativa: await projurisCampo.integracaoAtiva(req) });
    } catch (erro) {
        console.error('Erro em integracao_projuris.ativa:', erro);
        res.status(500).json({ message: 'Erro ao consultar a integração com o ProJuris.' });
    }
};

module.exports._interno = { paraTela, PERMISSOES, TIPOS_DIFERENCA };
