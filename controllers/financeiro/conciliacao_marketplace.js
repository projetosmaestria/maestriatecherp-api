const Empresa = require('../../models/parametro/empresa');
const helper = require('../../utils/helper.util');
const auditoria = require('../../utils/auditoria');
const filiais = require('../../utils/filiais_usuario');
const bancoEmpresa = require('../../utils/banco_empresa');
const contexto = require('../../utils/contexto_requisicao');
const empresasCnpj = require('../../services/geral/empresa_cnpj');
const ml = require('../../services/marketplace/mercado_livre');
const shopee = require('../../services/marketplace/shopee');

/*
 * Financeiro > Conciliação marketplace — etapa 1: só as contas conectadas (Mercado Livre / Mercado Pago).
 *
 *   GET    /conciliacao_marketplace/contas                       contas conectadas das empresas liberadas (465.01 ou 465.04)
 *   POST   /conciliacao_marketplace/contas/conectar              { empresa, apelido, retorno } → { url } para autorizar (465.04)
 *   DELETE /conciliacao_marketplace/contas/:id                   desconecta (apaga os acessos) (465.04)
 *   GET    /conciliacao_marketplace/mercado_livre/retorno        retorno do OAuth (público: conferido pelo state assinado)
 *   GET    /conciliacao_marketplace/shopee/retorno               retorno da autorização da loja da Shopee (público, state assinado)
 *   POST   /conciliacao_marketplace/contas/:id/sincronizar       busca os repasses da loja da Shopee no período (465.02)
 *
 * Permissão 465 - Conciliação de Arquivos MarketPlace (Financeiro > Recebimentos): .01 Acessar, .02 Processar,
 * .03 Estornar, .04 Conectar conta. Os acessos nunca saem da API (criptografados em marketplace_conta).
 */

const PERMISSOES = { acessar: '465.01', processar: '465.02', conectar: '465.04' };
const FUNCOES = { '465.01': 'Acessar', '465.02': 'Processar', '465.04': 'Conectar conta' };
const CAMINHO = 'Cadastros &gt; Colaboradores &gt; Busque o Vendedor &gt; Coluna de Ações &gt; Permissões de Acesso &gt; Aba Financeiro &gt; Recebimentos &gt; 465 - Conciliação de Arquivos MarketPlace';

const LOG = {
    tabela: 'marketplace_conta',
    entidade: 'Conta do marketplace',
    rotulos: {
        empresa_id: 'Empresa', plataforma: 'Marketplace', usuario_externo_id: 'Conta no Mercado Livre', nome_externo: 'Apelido no Mercado Livre',
        apelido: 'Nome da conta', situacao_texto: 'Situação',
    },
};
const paraLog = (c) => (c ? {
    empresa_id: c.empresa_id, plataforma: c.plataforma, usuario_externo_id: c.usuario_externo_id, nome_externo: c.nome_externo,
    apelido: c.apelido, situacao_texto: c.situacao_texto,
} : null);

function semPermissao(res, acao, codigo) {
    return res.status(403).json({
        message: `Você não tem permissão para ${acao}.<br><br><b>Solicite a um supervisor a liberação no caminho:</b><br><small>${CAMINHO} &gt; Marcar ${FUNCOES[codigo]} (${codigo})</small>`,
    });
}

const pode = (req, codigo) => helper.verificarPermissao(codigo, req.userId);
const NAO_LIBERADA = 'Empresa não encontrada ou não liberada para você (Cadastros > Colaboradores > Liberação de filial).';

async function empresaLiberada(req, id) {
    if (!/^\d+$/.test(String(id ?? ''))) return false;
    if (!(await filiais.liberada(req, Number(id)))) return false;
    return !!(await Empresa.findOne({ where: { codigo: Number(id) }, attributes: ['codigo'] }));
}

function erroHttp(res, erro, padrao) {
    const status = erro && erro.status >= 400 && erro.status < 600 ? erro.status : 500;
    const conhecido = erro instanceof ml.oauth.ErroOAuth || erro instanceof shopee.ErroShopee;
    if (status >= 500 && !conhecido) console.error(padrao, erro && (erro.message || erro));
    return res.status(status).json({ message: status >= 500 && !conhecido ? padrao : erro.message });
}

module.exports.listar = async function (req, res) {
    try {
        if (!(await pode(req, PERMISSOES.acessar)) && !(await pode(req, PERMISSOES.conectar))) {
            return semPermissao(res, 'consultar as contas do marketplace', PERMISSOES.acessar);
        }
        let empresas = await filiais.permitidas(req);
        if (req.query.empresa !== undefined && req.query.empresa !== '') {
            if (!(await empresaLiberada(req, req.query.empresa))) return res.status(404).json({ message: NAO_LIBERADA });
            empresas = [Number(req.query.empresa)];
        }
        const data = await ml.contas.listar({ empresas, incluirDesconectadas: req.query.desconectadas === '1' });
        res.json({ data, total: data.length, conexao_disponivel: ml.config.pendencias().length === 0, conexao_shopee: shopee.config.pendencias().length === 0 });
    } catch (erro) {
        erroHttp(res, erro, 'Erro ao consultar as contas do marketplace.');
    }
};

module.exports.conectar = async function (req, res) {
    try {
        if (!(await pode(req, PERMISSOES.conectar))) return semPermissao(res, 'conectar contas do marketplace', PERMISSOES.conectar);
        const b = req.body || {};
        if (!(await empresaLiberada(req, b.empresa))) return res.status(404).json({ message: NAO_LIBERADA });
        const apelido = String(b.apelido || '').trim();
        if (apelido.length > 60) return res.status(422).json({ message: 'Revise os campos: o nome da conta aceita no máximo 60 caracteres.', campos: ['apelido'] });
        const retorno = String(b.retorno || '').trim();
        if (retorno && (!ml.config.urlSegura(retorno) || retorno.length > 300)) {
            return res.status(422).json({ message: 'Revise os campos: endereço de retorno inválido.', campos: ['retorno'] });
        }
        const plataforma = String(b.plataforma || 'MERCADO_LIVRE').toUpperCase();
        if (!ml.contas.PLATAFORMAS.includes(plataforma)) return res.status(422).json({ message: 'Revise os campos: marketplace inválido.', campos: ['plataforma'] });
        const cnpj = (req.empresa && req.empresa.cnpj) || '-';
        const dados = { cnpj, empresaId: Number(b.empresa), usuarioId: Number(req.userId), apelido, retorno };
        const { url } = plataforma === 'SHOPEE' ? shopee.oauth.urlAutorizacao(dados) : ml.oauth.urlAutorizacao(dados);
        res.json({ url });
    } catch (erro) {
        erroHttp(res, erro, 'Erro ao iniciar a conexão com o marketplace.');
    }
};

module.exports.desconectar = async function (req, res) {
    try {
        if (!(await pode(req, PERMISSOES.conectar))) return semPermissao(res, 'desconectar contas do marketplace', PERMISSOES.conectar);
        const id = helper.verificarDecodificarPk(req.params.id);
        const antes = await ml.contas.obter(id);
        if (!antes || !(await filiais.liberada(req, antes.empresa_id))) return res.status(404).json({ message: 'Conta do marketplace não encontrada ou de empresa não liberada para você.' });
        if (antes.situacao === 'D') return res.json({ message: 'A conta já estava desconectada.' });
        await ml.contas.desconectar(antes.id, req.userId);
        const depois = await ml.contas.obter(antes.id);
        await auditoria.registrar(req, { ...LOG, registroId: antes.id, acao: 'A', antes: paraLog(antes), depois: paraLog(depois), descricao: antes.apelido || antes.nome_externo });
        if (antes.manual === 'S') return res.json({ message: 'Conta inativada. Os movimentos e lotes continuam; para voltar a importar, reative no cadastro da conta.' });
        if (antes.plataforma === 'SHOPEE') return res.json({ message: 'Loja desconectada. Os acessos foram apagados do MaestriaTech; para cancelar também na Shopee, remova o aplicativo da MaestriaTech na Central do Vendedor.' });
        res.json({ message: 'Conta desconectada. Os acessos foram apagados do MaestriaTech; para revogar também no Mercado Livre, remova a aplicação da MaestriaTech em Minha conta > Configurações > Segurança > Aplicativos conectados.' });
    } catch (erro) {
        erroHttp(res, erro, 'Erro ao desconectar a conta do marketplace.');
    }
};

/** Página simples (sem dados de acesso) mostrada no navegador ao fim da autorização. */
function pagina(res, status, titulo, mensagem) {
    const esc = (t) => String(t).replace(/[&<>"']/g, (c) => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' }[c]));
    res.status(status).type('html').send(`<!doctype html><html lang="pt-br"><head><meta charset="utf-8"><meta name="viewport" content="width=device-width, initial-scale=1">
<title>${esc(titulo)}</title><style>body{font-family:Arial,sans-serif;background:#f4f6f8;color:#1f2d3a;margin:0;padding:32px 16px}
main{max-width:520px;margin:0 auto;background:#fff;border-radius:12px;padding:24px;box-shadow:0 1px 4px rgba(0,0,0,.08)}h1{font-size:20px;margin:0 0 12px}</style></head>
<body><main><h1>${esc(titulo)}</h1><p>${esc(mensagem)}</p><p>Pode fechar esta janela e voltar ao MaestriaTech.</p></main></body></html>`);
}

function voltar(res, dados, ok, mensagem) {
    if (dados && dados.retorno && ml.config.urlSegura(dados.retorno)) {
        const u = new URL(dados.retorno);
        u.searchParams.set('marketplace_conexao', ok ? 'ok' : 'erro');
        u.searchParams.set('mensagem', mensagem.slice(0, 200));
        return res.redirect(302, u.toString());
    }
    return pagina(res, ok ? 200 : 400, ok ? 'Conta conectada' : 'Não foi possível conectar', mensagem);
}

/*
 * Retorno do OAuth do Mercado Livre (URL única cadastrada na aplicação da Xkey).
 * 1. lê a instalação do state; se for de outra instalação, encaminha (só para as cadastradas em MARKETPLACE_INSTALACOES);
 * 2. confere assinatura e validade do state; 3. entra no banco da empresa do state; 4. troca o código pelo token,
 * lê a conta autorizada e grava criptografado; 5. auditoria em nome de quem iniciou a conexão.
 */
module.exports.retornoMercadoLivre = async function (req, res) {
    const q = req.query || {};
    const conf = ml.config.ler();
    const previa = ml.estado.lerSemConferir(q.state);
    if (previa && previa.i && previa.i !== conf.instalacao) {
        const destino = conf.instalacoes[previa.i];
        if (!destino) return pagina(res, 400, 'Não foi possível conectar', 'O retorno da autorização é de uma instalação do MaestriaTech que não está cadastrada neste servidor. Avise o suporte da Xkey.');
        const u = new URL(destino);
        for (const campo of ['code', 'state', 'error', 'error_description']) if (q[campo]) u.searchParams.set(campo, String(q[campo]));
        return res.redirect(302, u.toString());
    }

    let dados;
    try {
        dados = ml.estado.conferir(q.state);
    } catch (erro) {
        return pagina(res, 400, 'Não foi possível conectar', erro.message);
    }
    if (q.error) {
        const negou = String(q.error) === 'access_denied';
        return voltar(res, dados, false, negou ? 'A autorização foi recusada no Mercado Livre.' : 'O Mercado Livre não concluiu a autorização. Tente de novo.');
    }

    const executar = async () => {
        try {
            const token = await ml.oauth.trocarCodigo(q.code, dados);
            const externo = await ml.oauth.usuarioAtual(token.acesso).catch(() => ({ id: token.usuarioExternoId, apelido: '' }));
            const r = await ml.contas.gravarConexao({ empresaId: dados.empresaId, apelido: dados.apelido, token, externo, usuarioId: dados.usuarioId });
            const depois = await ml.contas.obter(r.id);
            // A auditoria é em nome de quem iniciou a conexão (o retorno chega sem a sessão do SAX)
            req.userId = dados.usuarioId;
            await auditoria.registrar(req, { ...LOG, registroId: r.id, acao: r.novo ? 'I' : 'A', antes: paraLog(r.antes), depois: paraLog(depois), descricao: depois.apelido || depois.nome_externo });
            return voltar(res, dados, true, `Conta ${depois.nome_externo || depois.usuario_externo_id} conectada à empresa ${dados.empresaId}.`);
        } catch (erro) {
            if (!(erro instanceof ml.oauth.ErroOAuth) && !(erro instanceof ml.contas.ErroConta)) console.error('Erro no retorno do Mercado Livre:', erro && (erro.message || erro));
            const mensagem = erro instanceof ml.oauth.ErroOAuth || erro instanceof ml.contas.ErroConta ? erro.message : 'Erro ao gravar a conexão com o Mercado Livre.';
            return voltar(res, dados, false, mensagem);
        }
    };

    if (!bancoEmpresa.multiEmpresa()) return executar();
    try {
        const empresa = await empresasCnpj.localizar(dados.cnpj);
        req.empresa = empresa;
        return contexto.executar({ empresa, userId: dados.usuarioId }, executar);
    } catch (erro) {
        return voltar(res, dados, false, 'Não foi possível identificar a empresa da autorização.');
    }
};

/*
 * Retorno da autorização da loja da Shopee (SHOPEE_REDIRECT_URI, com o state na query). A Shopee acrescenta code e
 * shop_id. Mesmo caminho do Mercado Livre: encaminha o retorno de outra instalação, confere o state, entra no banco da
 * empresa do state, troca o código pelo acesso da loja, lê o nome da loja e grava cifrado; auditoria em nome de quem
 * iniciou a conexão.
 */
module.exports.retornoShopee = async function (req, res) {
    const q = req.query || {};
    const conf = shopee.config.ler();
    const previa = ml.estado.lerSemConferir(q.state);
    if (previa && previa.i && previa.i !== conf.instalacao) {
        const destino = conf.instalacoes[previa.i];
        if (!destino) return pagina(res, 400, 'Não foi possível conectar', 'O retorno da autorização é de uma instalação do MaestriaTech que não está cadastrada neste servidor. Avise o suporte da MaestriaTech.');
        const u = new URL(destino);
        for (const campo of ['code', 'shop_id', 'main_account_id', 'state']) if (q[campo]) u.searchParams.set(campo, String(q[campo]));
        return res.redirect(302, u.toString());
    }

    let dados;
    try {
        dados = ml.estado.conferir(q.state);
    } catch (erro) {
        return pagina(res, 400, 'Não foi possível conectar', erro.message);
    }
    if (!q.code) return voltar(res, dados, false, 'A Shopee não concluiu a autorização da loja. Tente de novo.');
    if (!q.shop_id) return voltar(res, dados, false, 'A autorização veio da conta principal, sem a loja: na Shopee, escolha a loja a autorizar.');

    const executar = async () => {
        try {
            const token = await shopee.oauth.trocarCodigo(q.code, q.shop_id);
            const externo = await shopee.oauth.lojaAtual({ acesso: token.acesso, shopId: token.usuarioExternoId }).catch(() => ({ id: token.usuarioExternoId, apelido: '' }));
            const r = await ml.contas.gravarConexao({ plataforma: 'SHOPEE', empresaId: dados.empresaId, apelido: dados.apelido, token, externo, usuarioId: dados.usuarioId });
            const depois = await ml.contas.obter(r.id);
            req.userId = dados.usuarioId;
            await auditoria.registrar(req, { ...LOG, registroId: r.id, acao: r.novo ? 'I' : 'A', antes: paraLog(r.antes), depois: paraLog(depois), descricao: depois.apelido || depois.nome_externo });
            return voltar(res, dados, true, `Loja ${depois.nome_externo || depois.usuario_externo_id} da Shopee conectada à empresa ${dados.empresaId}.`);
        } catch (erro) {
            const conhecido = erro instanceof shopee.ErroShopee || erro instanceof ml.contas.ErroConta;
            if (!conhecido) console.error('Erro no retorno da Shopee:', erro && (erro.message || erro));
            return voltar(res, dados, false, conhecido ? erro.message : 'Erro ao gravar a conexão com a Shopee.');
        }
    };

    if (!bancoEmpresa.multiEmpresa()) return executar();
    try {
        const empresa = await empresasCnpj.localizar(dados.cnpj);
        req.empresa = empresa;
        return contexto.executar({ empresa, userId: dados.usuarioId }, executar);
    } catch (erro) {
        return voltar(res, dados, false, 'Não foi possível identificar a empresa da autorização.');
    }
};

/** Busca os repasses da loja da Shopee no período (data_inicial, data_final; padrão: últimos 7 dias). 465.02. */
module.exports.sincronizar = async function (req, res) {
    try {
        if (!(await pode(req, PERMISSOES.processar))) return semPermissao(res, 'buscar os repasses do marketplace', PERMISSOES.processar);
        const conta = await ml.contas.obter(helper.verificarDecodificarPk(req.params.id));
        if (!conta || !(await filiais.liberada(req, conta.empresa_id))) return res.status(404).json({ message: 'Conta do marketplace não encontrada ou de empresa não liberada para você.' });
        if (conta.plataforma !== 'SHOPEE') return res.status(409).json({ message: 'A busca pela API é só das lojas da Shopee. No Mercado Livre, importe o relatório de liberações.' });
        const b = req.body || {};
        const r = await shopee.sincronizar({ conta, inicio: b.data_inicial || undefined, fim: b.data_final || undefined, usuarioId: req.userId });
        res.json({
            ...r,
            message: `${r.pedidos} pedido(s) liberado(s) de ${r.periodo.inicio.split('-').reverse().join('/')} a ${r.periodo.fim.split('-').reverse().join('/')}: ${r.novos} movimento(s) novo(s), ${r.existentes} já trazido(s) antes.`,
        });
    } catch (erro) {
        if (erro instanceof shopee.ErroSincronizacao) return res.status(erro.status).json({ message: erro.message });
        if (erro instanceof ml.contas.ErroConta) return res.status(erro.status || 409).json({ message: erro.message });
        erroHttp(res, erro, 'Erro ao buscar os repasses da Shopee.');
    }
};
