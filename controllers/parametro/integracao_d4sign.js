const { QueryTypes } = require('sequelize');
const db_principal = require('../../databases/sq_principal');
const Empresa = require('../../models/parametro/empresa');
const helper = require('../../utils/helper.util');
const auditoria = require('../../utils/auditoria');
const bancoEmpresa = require('../../utils/banco_empresa');
const filiais = require('../../utils/filiais_usuario');
const { colunasExistentes } = require('../../utils/parametros_cliente');
const cliente = require('../../services/assinatura/cliente');

/*
 * Parâmetros e Configurações > Integrações > D4Sign (no desktop: Supervisor > Cadastro/parâmetros de empresas >
 * Integrações > Assinatura Eletrônica > D4Sign, uCadParametroD4Sign.pas). Tabela do desktop:
 * ${DB_PREFIX}_principal.integracao_assinaturaeletronicad4sign, uma linha por empresa (o desktop lê a primeira).
 *
 *   GET  /empresa/:id/integracao_d4sign           configuração (token e chave nunca voltam)            1014.01 / 315.01
 *   PUT  /empresa/:id/integracao_d4sign           grava (token e chave vazios mantêm os atuais)        1014.03 / 315.03
 *   POST /empresa/:id/integracao_d4sign/testar    lista os cofres da conta (teste de conexão)          1014.06 / 315.03
 *   POST /empresa/:id/integracao_d4sign/pastas    pastas de um cofre { cofre }                         1014.06 / 315.03
 *
 * O teste e as pastas usam o que está na tela (url, token, chave; vazios = os gravados), sem gravar. As chamadas à
 * D4Sign seguem a trava do serviço (services/assinatura/cliente.js): endereço local (simulador) ou ASSINATURA_LIBERADA=S.
 *
 * Campos: ativo, ambiente (producao | sandbox | outro, com url), salva_contrato ("Guarda cópia do contrato enviado"),
 * altera_status + status_solicitacao (desktop) e status_concluida (SAX Web: ao concluir a assinatura), cofre_padrao e
 * pasta_padrao (SAX Web: começam selecionados no envio; o desktop continua escolhendo na janela de envio).
 */

const PERMISSOES = { consultar: ['1014.01', '315.01'], alterar: ['1014.03', '315.03'], testar: ['1014.06', '315.03'] };
const CAMINHO_1014 = 'Cadastros &gt; Colaboradores &gt; Busque o Vendedor &gt; Coluna de Ações &gt; Permissões de Acesso &gt; Aba Venda e Faturamento &gt; Supervisor &gt; 1014 - Parâmetros das integrações';
const FUNCOES = { consultar: 'Consultar (1014.01)', alterar: 'Alterar (1014.03)', testar: 'Testar conexão (1014.06)' };
const URLS = { producao: 'https://secure.d4sign.com.br', sandbox: 'https://sandbox.d4sign.com.br' };
const NAO_LIBERADA = 'Empresa não encontrada ou não liberada para você (Cadastros > Colaboradores > Liberação de filial).';
const UUID = /^[A-Za-z0-9-]{8,50}$/;
const LOG = {
    tabela: 'integracao_assinaturaeletronicad4sign', entidade: 'Integração D4Sign',
    rotulos: {
        ativo: 'Integração ativa', url: 'Endereço da D4Sign', token: 'Token', chave: 'Chave (cryptKey)', salva_contrato: 'Guarda cópia do documento enviado',
        altera_status: 'Altera o status', status_solicitacao: 'Status ao solicitar a assinatura', status_concluida: 'Status ao concluir a assinatura',
        cofre_padrao: 'Cofre padrão', pasta_padrao: 'Pasta padrão',
    },
};

const P = () => bancoEmpresa.prefixo();
const PRI = () => `${P()}_principal`;
const texto = (v) => String(v ?? '').trim();
const sn = (v) => (texto(v).toUpperCase() === 'S' ? 'S' : 'N');
const consultar = (sql, replacements) => db_principal.query(sql, { type: QueryTypes.SELECT, replacements });

async function temPermissao(req, tipo) {
    for (const codigo of PERMISSOES[tipo]) if (await helper.verificarPermissao(codigo, req.userId)) return true;
    return false;
}
function semPermissao(res, acao, tipo) {
    return res.status(403).json({
        message: `Você não tem permissão para ${acao}.<br><br><b>Solicite a um supervisor a liberação no caminho:</b><br><small>${CAMINHO_1014} &gt; Marcar ${FUNCOES[tipo]}</small>`,
        permissao: PERMISSOES[tipo][0],
    });
}
async function empresaExiste(id, req) {
    if (!/^\d+$/.test(String(id))) return false;
    if (req && !(await filiais.liberada(req, Number(id)))) return false;
    return !!(await Empresa.findOne({ where: { codigo: Number(id) }, attributes: ['codigo'] }));
}

/** Colunas do SAX Web que a base tem (sem o script, a tela esconde os campos e não grava). */
async function colunasWeb() {
    const c = new Set((await colunasExistentes('integracao_assinaturaeletronicad4sign', ['STATUS_ASSINATURA_CONCLUIDA', 'COFRE_PADRAO', 'PASTA_PADRAO']).catch(() => []))
        .map((x) => String(x).toUpperCase()));
    return { concluida: c.has('STATUS_ASSINATURA_CONCLUIDA'), cofre: c.has('COFRE_PADRAO') && c.has('PASTA_PADRAO') };
}

/** Linha da empresa: a de menor ID, a mesma que o desktop lê (TParametroD4Sign.CreateEmpresa). */
async function linhaDaEmpresa(empresaId) {
    const web = await colunasWeb();
    const [l] = await consultar(`SELECT ID, EMPRESA_ID, ATIVO, URL, TOKEN, CHAVE, SALVA_CONTRATO, ALTERA_STATUS, STATUS_SOLICITACAO_ASSINATURA,
            ${web.concluida ? 'STATUS_ASSINATURA_CONCLUIDA' : '0'} STATUS_ASSINATURA_CONCLUIDA,
            ${web.cofre ? 'COFRE_PADRAO, PASTA_PADRAO' : 'NULL COFRE_PADRAO, NULL PASTA_PADRAO'}
        FROM ${PRI()}.integracao_assinaturaeletronicad4sign WHERE EMPRESA_ID = :empresa ORDER BY ID LIMIT 1`, { empresa: Number(empresaId) });
    return { linha: l || null, web };
}

const ambienteDaUrl = (url) => Object.keys(URLS).find((k) => URLS[k] === texto(url).replace(/\/+$/, '').toLowerCase()) || (texto(url) ? 'outro' : 'producao');

async function nomeStatus(codigo) {
    if (!(Number(codigo) > 0)) return null;
    const [s] = await consultar(`SELECT TRIM(DESCRICAO) d FROM ${P()}_publico.cad_status WHERE CODIGO = :codigo`, { codigo: Number(codigo) }).catch(() => []);
    return s ? s.d : null;
}

/** Dados da tela (sem segredos). */
async function paraTela(empresaId) {
    const { linha: l, web } = await linhaDaEmpresa(empresaId);
    const base = {
        empresa_id: Number(empresaId), configurado: !!l, colunas_web: web,
        servidor: { chamadas_liberadas: process.env.ASSINATURA_LIBERADA === 'S', retorno_automatico: !!process.env.ASSINATURA_RETORNO_URL },
    };
    if (!l) {
        return {
            ...base, ativo: 'N', ambiente: 'producao', url: URLS.producao, possui_token: false, possui_chave: false, salva_contrato: 'N',
            altera_status: 'N', status_solicitacao: null, status_solicitacao_nome: null, status_concluida: null, status_concluida_nome: null,
            cofre_padrao: null, pasta_padrao: null,
        };
    }
    const solicitacao = Number(l.STATUS_SOLICITACAO_ASSINATURA) || null;
    const concluida = Number(l.STATUS_ASSINATURA_CONCLUIDA) || null;
    return {
        ...base,
        ativo: sn(l.ATIVO), ambiente: ambienteDaUrl(l.URL), url: texto(l.URL).replace(/\/+$/, ''),
        // Endereço local (simulador do ambiente demo): chamado mesmo com as chamadas desligadas no servidor
        local: !!cliente.enderecoLocal(texto(l.URL)),
        possui_token: texto(l.TOKEN) !== '', possui_chave: texto(l.CHAVE) !== '', salva_contrato: sn(l.SALVA_CONTRATO),
        altera_status: sn(l.ALTERA_STATUS),
        status_solicitacao: solicitacao, status_solicitacao_nome: await nomeStatus(solicitacao),
        status_concluida: concluida, status_concluida_nome: await nomeStatus(concluida),
        cofre_padrao: texto(l.COFRE_PADRAO) || null, pasta_padrao: texto(l.PASTA_PADRAO) || null,
    };
}

const paraLog = (t, trocados = {}) => (t ? {
    ativo: t.ativo, url: t.url, salva_contrato: t.salva_contrato, altera_status: t.altera_status,
    token: trocados.token || (t.possui_token ? 'configurado' : ''), chave: trocados.chave || (t.possui_chave ? 'configurada' : ''),
    status_solicitacao: t.status_solicitacao ? `${t.status_solicitacao} - ${t.status_solicitacao_nome || ''}` : '',
    status_concluida: t.status_concluida ? `${t.status_concluida} - ${t.status_concluida_nome || ''}` : '',
    cofre_padrao: t.cofre_padrao || '', pasta_padrao: t.pasta_padrao || '',
} : null);

module.exports.obter = async function (req, res) {
    try {
        if (!await temPermissao(req, 'consultar')) return semPermissao(res, 'consultar a integração com a D4Sign', 'consultar');
        if (!await empresaExiste(req.params.id, req)) return res.status(404).json({ message: NAO_LIBERADA });
        res.json(await paraTela(req.params.id));
    } catch (erro) {
        console.error('Erro em integracao_d4sign.obter:', erro);
        res.status(500).json({ message: 'Erro ao consultar a integração com a D4Sign.' });
    }
};

/** URL conforme o ambiente escolhido (produção, sandbox ou outro endereço). '' = inválida. */
function urlDoCorpo(b, atual) {
    const ambiente = texto(b.ambiente) || (atual ? atual.ambiente : 'producao');
    if (URLS[ambiente]) return URLS[ambiente];
    const url = texto(b.url).replace(/\/+$/, '');
    return /^https?:\/\/[^\s/]+/i.test(url) && url.length <= 500 ? url : '';
}

module.exports.salvar = async function (req, res) {
    if (!await temPermissao(req, 'alterar')) return semPermissao(res, 'alterar a integração com a D4Sign', 'alterar');
    const empresaId = req.params.id;
    try {
        if (!await empresaExiste(empresaId, req)) return res.status(404).json({ message: NAO_LIBERADA });
        const b = req.body || {};
        const antes = await paraTela(empresaId);
        const web = antes.colunas_web;
        const problemas = [];
        const ativo = sn(b.ativo !== undefined ? b.ativo : antes.ativo);
        const url = urlDoCorpo(b, antes);
        if (!url) problemas.push('Endereço da D4Sign inválido (comece com https://)');
        const token = texto(b.token);
        const chave = texto(b.chave);
        if (token.length > 500) problemas.push('Token aceita no máximo 500 caracteres');
        if (chave.length > 500) problemas.push('Chave aceita no máximo 500 caracteres');
        if (ativo === 'S' && !token && !antes.possui_token) problemas.push('Para ligar, informe o token da D4Sign');
        const alteraStatus = sn(b.altera_status !== undefined ? b.altera_status : antes.altera_status);
        const statusSolicitacao = Number(b.status_solicitacao !== undefined ? b.status_solicitacao : antes.status_solicitacao) || 0;
        const statusConcluida = web.concluida ? (Number(b.status_concluida !== undefined ? b.status_concluida : antes.status_concluida) || 0) : 0;
        for (const [codigo, rotulo] of [[statusSolicitacao, 'Status ao solicitar a assinatura'], [statusConcluida, 'Status ao concluir a assinatura']]) {
            if (codigo && !(await nomeStatus(codigo))) problemas.push(`${rotulo}: o status ${codigo} não existe`);
        }
        if (alteraStatus === 'S' && !statusSolicitacao && !statusConcluida) problemas.push('Para alterar o status, escolha o status ao solicitar ou ao concluir a assinatura');
        const cofre = web.cofre ? texto(b.cofre_padrao !== undefined ? b.cofre_padrao : antes.cofre_padrao) : '';
        const pasta = web.cofre ? texto(b.pasta_padrao !== undefined ? b.pasta_padrao : antes.pasta_padrao) : '';
        if (cofre && !UUID.test(cofre)) problemas.push('Cofre padrão inválido');
        if (pasta && !UUID.test(pasta)) problemas.push('Pasta padrão inválida');
        if (pasta && !cofre) problemas.push('Escolha o cofre da pasta padrão');
        if (problemas.length) return res.status(422).json({ message: `Revise os campos: ${problemas.join('; ')}.`, campos: problemas });

        // Como o desktop: sem "altera o status", os status ficam zerados
        const repl = {
            empresa: Number(empresaId), ativo, url, salva: sn(b.salva_contrato !== undefined ? b.salva_contrato : antes.salva_contrato), altera: alteraStatus,
            solicitacao: alteraStatus === 'S' ? statusSolicitacao : 0, concluida: alteraStatus === 'S' ? statusConcluida : 0,
            cofre: cofre || null, pasta: pasta || null, token, chave,
        };
        const sets = ['ATIVO = :ativo', 'URL = :url', 'SALVA_CONTRATO = :salva', 'ALTERA_STATUS = :altera', 'STATUS_SOLICITACAO_ASSINATURA = :solicitacao'];
        if (web.concluida) sets.push('STATUS_ASSINATURA_CONCLUIDA = :concluida');
        if (web.cofre) sets.push('COFRE_PADRAO = :cofre', 'PASTA_PADRAO = :pasta');
        if (token) sets.push('TOKEN = :token');
        if (chave) sets.push('CHAVE = :chave');
        const { linha } = await linhaDaEmpresa(empresaId);
        if (linha) {
            await db_principal.query(`UPDATE ${PRI()}.integracao_assinaturaeletronicad4sign SET ${sets.join(', ')} WHERE ID = :id`, { type: QueryTypes.UPDATE, replacements: { ...repl, id: linha.ID } });
        } else {
            const colunas = ['EMPRESA_ID', 'ATIVO', 'URL', 'TOKEN', 'CHAVE', 'SALVA_CONTRATO', 'ALTERA_STATUS', 'STATUS_SOLICITACAO_ASSINATURA'];
            const valores = [':empresa', ':ativo', ':url', ':token', ':chave', ':salva', ':altera', ':solicitacao'];
            if (web.concluida) { colunas.push('STATUS_ASSINATURA_CONCLUIDA'); valores.push(':concluida'); }
            if (web.cofre) { colunas.push('COFRE_PADRAO', 'PASTA_PADRAO'); valores.push(':cofre', ':pasta'); }
            await db_principal.query(`INSERT INTO ${PRI()}.integracao_assinaturaeletronicad4sign (${colunas.join(', ')}) VALUES (${valores.join(', ')})`,
                { type: QueryTypes.INSERT, replacements: repl });
        }
        const depois = await paraTela(empresaId);
        const trocados = {};
        if (token) trocados.token = antes.possui_token ? 'alterado' : 'configurado';
        if (chave) trocados.chave = antes.possui_chave ? 'alterada' : 'configurada';
        await auditoria.registrar(req, { ...LOG, registroId: Number(empresaId), acao: linha ? 'A' : 'I', descricao: `empresa ${empresaId}`, antes: linha ? paraLog(antes) : null, depois: paraLog(depois, trocados) });
        if (ativo === 'S') {
            await require('./integracoes').registrarAtivacao(req, Number(empresaId), 'd4sign').catch((e) => console.error('D4Sign: falha ao registrar a ativação na loja:', e.message));
        }
        res.json({ message: 'Integração com a D4Sign salva.', data: depois });
    } catch (erro) {
        console.error('Erro em integracao_d4sign.salvar:', erro);
        res.status(500).json({ message: 'Erro ao salvar a integração com a D4Sign.' });
    }
};

/** Configuração para o teste: o que veio da tela, completado com o gravado. */
async function confDoTeste(empresaId, b) {
    const { linha } = await linhaDaEmpresa(empresaId);
    const atual = linha ? { ambiente: ambienteDaUrl(linha.URL) } : null;
    const url = urlDoCorpo(b, atual) || (linha ? texto(linha.URL) : '');
    return cliente.configuracaoD4Sign({ url, token: texto(b.token) || (linha ? linha.TOKEN : ''), chave: texto(b.chave) || (linha ? linha.CHAVE : '') });
}

/** POST /empresa/:id/integracao_d4sign/testar — lista os cofres da conta. Só consultas; nada é gravado. */
module.exports.testar = async function (req, res) {
    if (!await temPermissao(req, 'testar')) return semPermissao(res, 'testar a integração com a D4Sign', 'testar');
    const empresaId = req.params.id;
    try {
        if (!await empresaExiste(empresaId, req)) return res.status(404).json({ message: NAO_LIBERADA });
        const conf = await confDoTeste(empresaId, req.body || {});
        if (!conf.url) return res.json({ ok: false, motivo: 'Informe o endereço da D4Sign.' });
        if (!conf.token) return res.json({ ok: false, motivo: 'Informe o token da D4Sign.' });
        if (!cliente.chamadaPermitida(conf.url)) {
            return res.json({ ok: false, motivo: 'As chamadas à assinatura eletrônica estão desligadas neste servidor da API (liberação feita pelo suporte da MaestriaTech).' });
        }
        const cofres = await cliente.listarCofres(conf);
        res.json({ ok: true, cofres, simulador: cliente.enderecoLocal(conf.url) });
    } catch (erro) {
        if (erro instanceof cliente.ErroAssinatura) return res.json({ ok: false, motivo: erro.message });
        console.error('Erro em integracao_d4sign.testar:', erro);
        res.status(500).json({ message: 'Erro ao testar a integração com a D4Sign.' });
    }
};

/** POST /empresa/:id/integracao_d4sign/pastas { cofre } — pastas do cofre, para escolher a pasta padrão. */
module.exports.pastas = async function (req, res) {
    if (!await temPermissao(req, 'testar')) return semPermissao(res, 'consultar as pastas da D4Sign', 'testar');
    const empresaId = req.params.id;
    try {
        if (!await empresaExiste(empresaId, req)) return res.status(404).json({ message: NAO_LIBERADA });
        const b = req.body || {};
        if (!UUID.test(texto(b.cofre))) return res.status(422).json({ message: 'Escolha o cofre.' });
        const conf = await confDoTeste(empresaId, b);
        if (!conf.url || !conf.token) return res.status(422).json({ message: 'Informe o endereço e o token da D4Sign.' });
        res.json({ pastas: await cliente.listarPastas(conf, texto(b.cofre)) });
    } catch (erro) {
        if (erro instanceof cliente.ErroAssinatura) return res.status(erro.status).json({ message: erro.message });
        console.error('Erro em integracao_d4sign.pastas:', erro);
        res.status(500).json({ message: 'Erro ao consultar as pastas da D4Sign.' });
    }
};

module.exports._interno = { paraTela, URLS, PERMISSOES };
