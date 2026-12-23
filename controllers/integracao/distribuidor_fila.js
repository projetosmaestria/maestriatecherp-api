const helper = require('../../utils/helper.util');
const auditoria = require('../../utils/auditoria');
const filiais = require('../../utils/filiais_usuario');
const configuracao = require('../../services/integracao/distribuidor/configuracao');
const fila = require('../../services/integracao/distribuidor/fila');
const produtos = require('../../services/integracao/distribuidor/produtos');

/*
 * Integração API Distribuidor — fila de envio dos produtos e vínculo do produto por empresa (Mais ações > API Distribuidor).
 * Pendências da tabela do desktop pendencias_integracao com API = 'DISTRIBUIDOR', da empresa (liberada ao usuário).
 *
 *   GET    /integracao/distribuidor/empresa/:id/fila               lista (situacao, busca, offset, limit)        1069.01 / 1014.01 / 315.01
 *   POST   /integracao/distribuidor/empresa/:id/fila/reenviar      { ids } envia agora, mesmo as esgotadas       1069.03
 *   POST   /integracao/distribuidor/empresa/:id/fila/enviar        envia agora a fila da empresa                  1069.03
 *   POST   /integracao/distribuidor/empresa/:id/fila/conferir      põe na fila todos os produtos com vínculo      1069.03
 *   DELETE /integracao/distribuidor/empresa/:id/fila               { ids } exclui (tudo ou nada)                  1069.04
 *   GET    /integracao/distribuidor/produto/:id                    vínculo por empresa                            1069.01 / 1014.01 / 315.01
 *   PUT    /integracao/distribuidor/produto/:id                    grava as empresas enviadas (tudo ou nada)      1069.03 / 1014.03 / 315.03
 *   POST   /integracao/distribuidor/produto/:id/enviar             põe o produto na fila                          1069.03
 */

const CAMINHO = 'Cadastros &gt; Colaboradores &gt; Busque o Vendedor &gt; Coluna de Ações &gt; Permissões de Acesso &gt; Aba Venda e Faturamento &gt; Configurações &gt; 1069 - API Distribuidor';
const PERMISSOES = {
    consultar: { codigos: ['1069.01', '1014.01', '315.01'], caminho: `${CAMINHO} &gt; Marcar Consultar pedidos (1069.01)` },
    enviar: { codigos: ['1069.03'], caminho: `${CAMINHO} &gt; Marcar Enviar produtos (1069.03)` },
    excluir: { codigos: ['1069.04'], caminho: `${CAMINHO} &gt; Marcar Excluir pendências (1069.04)` },
    vincular: { codigos: ['1069.03', '1014.03', '315.03'], caminho: `${CAMINHO} &gt; Marcar Enviar produtos (1069.03)` },
};
const NAO_LIBERADA = 'Empresa não encontrada ou não liberada para você (Cadastros > Colaboradores > Liberação de filial).';
const OCUPADA = 'A fila da API Distribuidor está sendo enviada agora pela rotina automática. Tente de novo em instantes.';
const ENVIO_DESLIGADO = 'O envio de produtos desta empresa está desligado (Integrações > API Distribuidor > Enviar produtos).';
const LOG = {
    tabela: 'pendencias_integracao', entidade: 'API Distribuidor: pendência de envio',
    rotulos: { objeto: 'O que enviar', id_objeto: 'Código', resultado: 'Último resultado', tentativas: 'Tentativas' },
};

async function pode(req, tipo) {
    for (const c of PERMISSOES[tipo].codigos) if (await helper.verificarPermissao(c, req.userId)) return true;
    return false;
}
function semPermissao(res, acao, tipo) {
    return res.status(403).json({
        message: `Você não tem permissão para ${acao}.<br><br><b>Solicite a um supervisor a liberação no caminho:</b><br><small>${PERMISSOES[tipo].caminho}</small>`,
        permissao: PERMISSOES[tipo].codigos[0],
    });
}
async function empresaLiberada(req) {
    const id = req.params.id;
    return /^\d+$/.test(String(id)) && (await filiais.liberada(req, Number(id))) ? Number(id) : null;
}
const lerIds = (b) => [...new Set((Array.isArray(b && b.ids) ? b.ids : []).map(Number).filter((x) => x > 0))].slice(0, 500);
function erroInterno(res, onde, erro, mensagem) {
    console.error(`Erro em distribuidor_fila.${onde}:`, erro && erro.message);
    res.status(500).json({ message: mensagem });
}

/** A empresa processa pela web? Senão 409 (a fila é do desktop). */
async function confDaWeb(res, empresa) {
    const conf = await configuracao.configuracao(empresa);
    if (!conf || !conf.ativo || conf.processadoPor !== 'WEB') {
        res.status(409).json({ message: 'A integração API Distribuidor desta empresa está desligada ou é processada pelo MaestriaTech desktop: a fila é enviada por lá (Integrações MaestriaTech).' });
        return null;
    }
    return conf;
}

// ------------------------------------------------------------------------------------------------ fila

module.exports.listar = async function (req, res) {
    try {
        if (!await pode(req, 'consultar')) return semPermissao(res, 'consultar a fila da API Distribuidor', 'consultar');
        const empresa = await empresaLiberada(req);
        if (!empresa) return res.status(404).json({ message: NAO_LIBERADA });
        res.json(await fila.listar(empresa, req.query || {}));
    } catch (erro) { erroInterno(res, 'listar', erro, 'Erro ao consultar a fila da API Distribuidor.'); }
};

module.exports.reenviar = async function (req, res) {
    if (!await pode(req, 'enviar')) return semPermissao(res, 'enviar as pendências da API Distribuidor', 'enviar');
    try {
        const empresa = await empresaLiberada(req);
        if (!empresa) return res.status(404).json({ message: NAO_LIBERADA });
        const ids = lerIds(req.body);
        if (!ids.length) return res.status(422).json({ message: 'Escolha as pendências a enviar.', erros: ['Escolha as pendências a enviar.'] });
        const linhas = await fila.linhasDaEmpresa(empresa, ids);
        if (linhas.length !== ids.length) return res.status(404).json({ message: 'Alguma pendência não existe mais (já foi enviada ou excluída). Atualize a lista: nada foi enviado.' });
        const fora = linhas.filter((l) => !fila.OBJETOS_WEB.includes(l.objeto));
        if (fora.length) {
            return res.status(409).json({ message: `Nada foi enviado: ${fora.length} pendência(s) (${[...new Set(fora.map((l) => fila.NOMES_OBJETO[l.objeto] || l.objeto))].join(', ')}) não são enviadas pela integração API Distribuidor (nem pelo MaestriaTech desktop). Desmarque-as ou exclua-as.`, ids: fora.map((l) => l.id) });
        }
        if (!await confDaWeb(res, empresa)) return;
        const r = await fila.processar({ empresaId: empresa, ids, manual: true, req });
        if (r.ocupado) return res.status(409).json({ message: OCUPADA });
        await auditoria.logDesktop(req, '5', `PENDENCIAS API DISTRIBUIDOR REENVIADAS PELO MaestriaTech (EMPRESA ${empresa}): ${ids.join(',')} - ${r.enviadas} ENVIADA(S), ${r.erros} COM ERRO`.slice(0, 1000)).catch(() => {});
        res.json({ message: `${r.enviadas} de ${r.processadas} pendência(s) enviada(s).`, ...r });
    } catch (erro) { erroInterno(res, 'reenviar', erro, 'Erro ao enviar as pendências da API Distribuidor.'); }
};

module.exports.enviar = async function (req, res) {
    if (!await pode(req, 'enviar')) return semPermissao(res, 'enviar a fila da API Distribuidor', 'enviar');
    try {
        const empresa = await empresaLiberada(req);
        if (!empresa) return res.status(404).json({ message: NAO_LIBERADA });
        const conf = await confDaWeb(res, empresa);
        if (!conf) return;
        const r = await fila.processar({ empresaId: empresa, req });
        if (r.ocupado) return res.status(409).json({ message: OCUPADA });
        res.json({ message: `${r.enviadas} enviada(s), ${r.erros} com erro${r.processadas ? '' : ' (nada a enviar agora)'}.`, ...r });
    } catch (erro) { erroInterno(res, 'enviar', erro, 'Erro ao enviar a fila da API Distribuidor.'); }
};

module.exports.conferir = async function (req, res) {
    if (!await pode(req, 'enviar')) return semPermissao(res, 'enviar os produtos ao distribuidor', 'enviar');
    try {
        const empresa = await empresaLiberada(req);
        if (!empresa) return res.status(404).json({ message: NAO_LIBERADA });
        const conf = await confDaWeb(res, empresa);
        if (!conf) return;
        if (!conf.enviarProdutos) return res.status(409).json({ message: ENVIO_DESLIGADO });
        const qtd = await fila.enfileirar(conf, await produtos.produtosDaEmpresa(empresa));
        await auditoria.logDesktop(req, '5', `API DISTRIBUIDOR: TODOS OS PRODUTOS POSTOS NA FILA PELO MaestriaTech (EMPRESA ${empresa}): ${qtd} PRODUTO(S)`).catch(() => {});
        res.json({ message: qtd ? `${qtd} produto(s) na fila: vão ao distribuidor nos próximos minutos.` : 'Nenhum produto com vínculo nesta empresa (Produtos > Mais ações > API Distribuidor).', produtos: qtd });
    } catch (erro) { erroInterno(res, 'conferir', erro, 'Erro ao pôr os produtos na fila.'); }
};

module.exports.excluir = async function (req, res) {
    if (!await pode(req, 'excluir')) return semPermissao(res, 'excluir pendências da API Distribuidor', 'excluir');
    try {
        const empresa = await empresaLiberada(req);
        if (!empresa) return res.status(404).json({ message: NAO_LIBERADA });
        const ids = lerIds(req.body);
        if (!ids.length) return res.status(422).json({ message: 'Escolha as pendências a excluir.', erros: ['Escolha as pendências a excluir.'] });
        const linhas = await fila.linhasDaEmpresa(empresa, ids);
        if (linhas.length !== ids.length) return res.status(404).json({ message: 'Alguma pendência não existe mais (já foi enviada ou excluída). Atualize a lista: nada foi excluído.' });
        await fila.excluir(linhas);
        for (const l of linhas) {
            await auditoria.registrar(req, {
                ...LOG, registroId: Number(l.id), acao: 'E', depois: null, descricao: `empresa ${empresa}: ${fila.NOMES_OBJETO[l.objeto] || l.objeto} ${l.id_objeto} excluída da fila`,
                antes: { objeto: fila.NOMES_OBJETO[l.objeto] || l.objeto, id_objeto: Number(l.id_objeto), resultado: l.resultado || '', tentativas: fila.tentativasDe(l) },
            });
        }
        res.json({ message: `${linhas.length} pendência(s) excluída(s).` });
    } catch (erro) { erroInterno(res, 'excluir', erro, 'Erro ao excluir as pendências da API Distribuidor.'); }
};

// ------------------------------------------------------------------------------------------------ vínculo do produto

/** Produto do caminho, ou null com a resposta já enviada. */
async function produtoDaRota(req, res) {
    const p = /^\d{1,9}$/.test(String(req.params.id)) ? await produtos.produtoDoSax(req.params.id) : null;
    if (!p) res.status(404).json({ message: `O produto ${String(req.params.id).slice(0, 20)} não foi encontrado.` });
    return p;
}

/** Empresas com a integração liberadas ao usuário. */
async function empresasLiberadas(req) {
    const saida = [];
    for (const e of await produtos.empresasDaIntegracao()) if (await filiais.liberada(req, e.empresa)) saida.push(e);
    return saida;
}

async function montarResposta(p, empresas) {
    const mapa = await produtos.vinculos(p.codigo, empresas.map((e) => e.empresa));
    return {
        id: Number(p.codigo), descricao: p.descricao || '', ativo: p.ativo,
        empresas: empresas.map((e) => ({
            empresa_id: e.empresa, empresa_nome: e.nome, integracao_ativa: e.ativo ? 'S' : 'N', processado_por: e.processado_por, enviar_produtos: e.enviar_produtos ? 'S' : 'N',
            situacao: mapa.get(e.empresa), codigo_enviado: produtos.codigoDoProduto(e, p),
        })),
    };
}

module.exports.produto = async function (req, res) {
    try {
        if (!await pode(req, 'consultar')) return semPermissao(res, 'consultar o vínculo do produto com a API Distribuidor', 'consultar');
        const p = await produtoDaRota(req, res);
        if (!p) return;
        res.json({ ...(await montarResposta(p, await empresasLiberadas(req))), pode_alterar: await pode(req, 'vincular'), pode_enviar: await pode(req, 'enviar') });
    } catch (erro) { erroInterno(res, 'produto', erro, 'Erro ao consultar o vínculo do produto.'); }
};

const NOMES_SITUACAO = { S: 'Ativo no distribuidor', N: 'Inativo no distribuidor', '': 'Não enviado' };

module.exports.salvarProduto = async function (req, res) {
    try {
        if (!await pode(req, 'vincular')) return semPermissao(res, 'alterar o vínculo do produto com a API Distribuidor', 'vincular');
        const p = await produtoDaRota(req, res);
        if (!p) return;
        const liberadas = await empresasLiberadas(req);
        if (!liberadas.length) return res.status(409).json({ message: 'Nenhuma empresa liberada para você tem a integração API Distribuidor (Integrações > API Distribuidor).' });
        const { empresas, erros } = produtos.validar(req.body, liberadas.map((e) => e.empresa));
        if (erros.length) return res.status(422).json({ message: `Corrija antes de gravar:<br>${erros.join('<br>')}`, erros });
        const ids = empresas.map((e) => e.empresa);
        const antes = await produtos.vinculos(p.codigo, ids);
        await require('../../databases/sq_principal').transaction((t) => produtos.gravar(p.codigo, empresas, t));
        const depois = await produtos.vinculos(p.codigo, ids);
        const plano = (m) => Object.fromEntries([...m].map(([e, s]) => [`e${e}`, NOMES_SITUACAO[s]]));
        await auditoria.registrar(req, {
            tabela: 'cad_prod', entidade: 'Produto', registroId: Number(p.codigo), acao: 'A', antes: plano(antes), depois: plano(depois),
            rotulos: Object.fromEntries(liberadas.map((e) => [`e${e.empresa}`, `API Distribuidor (${e.nome})`])), descricao: `${p.descricao || p.codigo}: vínculo com a API Distribuidor`,
        });
        // Mudou o vínculo: o distribuidor precisa saber (só nas empresas que enviam pela web)
        await require('../../services/integracao/distribuidor/enfileirar').produto(p.codigo);
        const saiu = ids.filter((e) => antes.get(e) === 'S' && !depois.get(e));
        res.json({
            message: `Vínculo com a API Distribuidor gravado.${saiu.length ? ' O produto deixa de ser enviado, mas continua no distribuidor como estava: para tirá-lo da venda lá, use "Inativo".' : ''}`,
            ...(await montarResposta(p, liberadas)),
        });
    } catch (erro) { erroInterno(res, 'salvarProduto', erro, 'Erro ao gravar o vínculo do produto.'); }
};

/** "Enviar agora": põe o produto na fila de cada empresa liberada que envia pela web e em que ele tem vínculo. */
module.exports.enviarProduto = async function (req, res) {
    try {
        if (!await pode(req, 'enviar')) return semPermissao(res, 'enviar o produto ao distribuidor', 'enviar');
        const p = await produtoDaRota(req, res);
        if (!p) return;
        const candidatas = (await empresasLiberadas(req)).filter((e) => e.ativo && e.processado_por === 'WEB' && e.enviar_produtos);
        if (!candidatas.length) return res.status(409).json({ message: 'Nenhuma empresa liberada para você envia produtos pelo MaestriaTech (Integrações > API Distribuidor > Enviar produtos).' });
        const mapa = await produtos.vinculos(p.codigo, candidatas.map((e) => e.empresa));
        const enviadas = candidatas.filter((e) => mapa.get(e.empresa)).map((e) => e.empresa);
        if (!enviadas.length) return res.status(409).json({ message: `O produto ${p.codigo} não tem vínculo com a API Distribuidor nas empresas que enviam. Marque a situação dele e grave.` });
        for (const empresaId of enviadas) await fila.enfileirar({ empresaId }, [p.codigo]);
        await auditoria.logDesktop(req, '5', `API DISTRIBUIDOR: PRODUTO ${p.codigo} POSTO NA FILA PELO MaestriaTech (EMPRESA(S) ${enviadas.join(',')})`).catch(() => {});
        res.json({ message: `Produto ${p.codigo} na fila da(s) empresa(s) ${enviadas.join(', ')}: vai ao distribuidor nos próximos minutos.`, empresas: enviadas });
    } catch (erro) { erroInterno(res, 'enviarProduto', erro, 'Erro ao pôr o produto na fila.'); }
};

module.exports.PERMISSOES = PERMISSOES;
