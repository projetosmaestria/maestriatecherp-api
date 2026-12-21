const helper = require('../../utils/helper.util');
const auditoria = require('../../utils/auditoria');
const filiais = require('../../utils/filiais_usuario');
const configuracao = require('../../services/integracao/sisecommerce/configuracao');
const fila = require('../../services/integracao/sisecommerce/fila');
const vinculos = require('../../services/integracao/sisecommerce/vinculos');

/*
 * Integração SIS eCommerce — fila de envio à loja (estoque, preço, nota, rastreio e situação do pedido; etapas 3 a 5) e
 * vínculos de produto, grade e padronizado com a loja por empresa (Mais ações > SIS eCommerce).
 * Pendências da tabela do desktop pendencias_integracao com API = 'SISECOMMERCE', da empresa (liberada ao usuário).
 *
 *   GET    /integracao/sisecommerce/empresa/:id/fila               lista (situacao, objeto, busca, offset, limit)   1014.01 / 315.01
 *   POST   /integracao/sisecommerce/empresa/:id/fila/reenviar      { ids } envia agora, mesmo as esgotadas          433.71
 *   POST   /integracao/sisecommerce/empresa/:id/fila/enviar        envia agora a fila da empresa                     433.71
 *   POST   /integracao/sisecommerce/empresa/:id/fila/conferir      põe na fila estoque e preço de todos os ligados   433.71
 *   DELETE /integracao/sisecommerce/empresa/:id/fila               { ids } exclui (tudo ou nada)                     433.73
 *   GET    /integracao/sisecommerce/vinculos/:tipo/:id             vínculos por empresa (produto|grade|padronizado)  1014.01 / 315.01
 *   PUT    /integracao/sisecommerce/vinculos/:tipo/:id             grava as empresas enviadas (tudo ou nada)         1014.03 / 315.03 / 433.71
 *   POST   /integracao/sisecommerce/vinculos/:tipo/:id/enviar      põe estoque e preço na fila (produto|grade)       433.71
 */

const CAMINHO_1014 = 'Cadastros &gt; Colaboradores &gt; Busque o Vendedor &gt; Coluna de Ações &gt; Permissões de Acesso &gt; Aba Venda e Faturamento &gt; Supervisor &gt; 1014 - Parâmetros das integrações';
const CAMINHO_433 = 'Cadastros &gt; Colaboradores &gt; Busque o Vendedor &gt; Coluna de Ações &gt; Permissões de Acesso &gt; Aba Venda e Faturamento &gt; Configurações &gt; 433 - Integrações MaestriaTech';
const PERMISSOES = {
    consultar: { codigos: ['1014.01', '315.01'], caminho: `${CAMINHO_1014} &gt; Marcar Consultar (1014.01)` },
    enviar: { codigos: ['433.71'], caminho: `${CAMINHO_433} &gt; Marcar Sincronizar Dados SISeCommerce (433.71)` },
    excluir: { codigos: ['433.73'], caminho: `${CAMINHO_433} &gt; Marcar Excluir Pendências SISeCommerce (433.73)` },
    vincular: { codigos: ['1014.03', '315.03', '433.71'], caminho: `${CAMINHO_1014} &gt; Marcar Alterar (1014.03) — ou ${CAMINHO_433} &gt; Marcar Sincronizar Dados SISeCommerce (433.71)` },
};
const NAO_LIBERADA = 'Empresa não encontrada ou não liberada para você (Cadastros > Colaboradores > Liberação de filial).';
const OCUPADA = 'A fila da SIS eCommerce está sendo enviada agora pela rotina automática. Tente de novo em instantes.';
const LOG = {
    tabela: 'pendencias_integracao', entidade: 'SIS eCommerce: pendência de envio',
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
    console.error(`Erro em sisecommerce_fila.${onde}:`, erro && erro.message);
    res.status(500).json({ message: mensagem });
}

/** A empresa processa pela web? Senão 409 (a fila é do desktop). */
async function confDaWeb(res, empresa) {
    const conf = await configuracao.configuracao(empresa);
    if (!conf || !conf.ativo || conf.processadoPor !== 'WEB') {
        res.status(409).json({ message: 'A integração SIS eCommerce desta empresa está desligada ou é processada pelo MaestriaTech desktop: a fila é enviada por lá (Integrações MaestriaTech).' });
        return null;
    }
    return conf;
}

// ------------------------------------------------------------------------------------------------ fila

module.exports.listar = async function (req, res) {
    try {
        if (!await pode(req, 'consultar')) return semPermissao(res, 'consultar a fila da SIS eCommerce', 'consultar');
        const empresa = await empresaLiberada(req);
        if (!empresa) return res.status(404).json({ message: NAO_LIBERADA });
        res.json(await fila.listar(empresa, req.query || {}));
    } catch (erro) { erroInterno(res, 'listar', erro, 'Erro ao consultar a fila da SIS eCommerce.'); }
};

module.exports.reenviar = async function (req, res) {
    if (!await pode(req, 'enviar')) return semPermissao(res, 'enviar as pendências da SIS eCommerce', 'enviar');
    try {
        const empresa = await empresaLiberada(req);
        if (!empresa) return res.status(404).json({ message: NAO_LIBERADA });
        const ids = lerIds(req.body);
        if (!ids.length) return res.status(422).json({ message: 'Escolha as pendências a enviar.', erros: ['Escolha as pendências a enviar.'] });
        const linhas = await fila.linhasDaEmpresa(empresa, ids);
        if (linhas.length !== ids.length) return res.status(404).json({ message: 'Alguma pendência não existe mais (já foi enviada ou excluída). Atualize a lista: nada foi enviado.' });
        const fora = linhas.filter((l) => !fila.OBJETOS_WEB.includes(l.objeto));
        if (fora.length) {
            return res.status(409).json({ message: `Nada foi enviado: ${fora.length} pendência(s) (${[...new Set(fora.map((l) => fila.NOMES_OBJETO[l.objeto] || l.objeto))].join(', ')}) não são enviadas pela integração SIS eCommerce (nem pelo MaestriaTech desktop). Desmarque-as ou exclua-as.`, ids: fora.map((l) => l.id) });
        }
        if (!await confDaWeb(res, empresa)) return;
        const r = await fila.processar({ empresaId: empresa, ids, manual: true, req });
        if (r.ocupado) return res.status(409).json({ message: OCUPADA });
        await auditoria.logDesktop(req, '5', `PENDENCIAS SIS ECOMMERCE REENVIADAS PELO MaestriaTech (EMPRESA ${empresa}): ${ids.join(',')} - ${r.enviadas} ENVIADA(S), ${r.erros} COM ERRO`.slice(0, 1000)).catch(() => {});
        res.json({ message: `${r.enviadas} de ${r.processadas} pendência(s) enviada(s).`, ...r });
    } catch (erro) { erroInterno(res, 'reenviar', erro, 'Erro ao enviar as pendências da SIS eCommerce.'); }
};

module.exports.enviar = async function (req, res) {
    if (!await pode(req, 'enviar')) return semPermissao(res, 'enviar a fila da SIS eCommerce', 'enviar');
    try {
        const empresa = await empresaLiberada(req);
        if (!empresa) return res.status(404).json({ message: NAO_LIBERADA });
        const conf = await confDaWeb(res, empresa);
        if (!conf) return;
        const r = await fila.processar({ empresaId: empresa, req });
        if (r.ocupado) return res.status(409).json({ message: OCUPADA });
        res.json({ message: `${r.enviadas} enviada(s), ${r.erros} com erro${r.processadas ? '' : ' (nada a enviar agora)'}.`, ...r });
    } catch (erro) { erroInterno(res, 'enviar', erro, 'Erro ao enviar a fila da SIS eCommerce.'); }
};

module.exports.conferir = async function (req, res) {
    if (!await pode(req, 'enviar')) return semPermissao(res, 'enviar o estoque e o preço à SIS eCommerce', 'enviar');
    try {
        const empresa = await empresaLiberada(req);
        if (!empresa) return res.status(404).json({ message: NAO_LIBERADA });
        const conf = await confDaWeb(res, empresa);
        if (!conf) return;
        const r = await fila.conferir(conf);
        await auditoria.logDesktop(req, '5', `SIS ECOMMERCE: ESTOQUE E PRECO DE TODOS OS PRODUTOS POSTOS NA FILA PELO MaestriaTech (EMPRESA ${empresa}): ${r.estoque} ESTOQUE(S), ${r.preco} PRECO(S)`).catch(() => {});
        res.json({ message: `${r.estoque} estoque(s) e ${r.preco} preço(s) na fila: a loja recebe nos próximos minutos.`, ...r });
    } catch (erro) { erroInterno(res, 'conferir', erro, 'Erro ao pôr o estoque e o preço na fila.'); }
};

module.exports.excluir = async function (req, res) {
    if (!await pode(req, 'excluir')) return semPermissao(res, 'excluir pendências da SIS eCommerce', 'excluir');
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
    } catch (erro) { erroInterno(res, 'excluir', erro, 'Erro ao excluir as pendências da SIS eCommerce.'); }
};

// ------------------------------------------------------------------------------------------------ vínculos

function tipoDe(req, res) {
    const tipo = String(req.params.tipo || '').toLowerCase();
    if (!vinculos.TIPOS[tipo]) { res.status(404).json({ message: 'Tipo inválido: use produto, grade ou padronizado.' }); return null; }
    if (!/^\d+$/.test(String(req.params.id || '')) || !(Number(req.params.id) > 0)) {
        res.status(422).json({ message: 'Código inválido.', erros: ['Código inválido.'] });
        return null;
    }
    return tipo;
}

/** Empresas com a integração liberadas ao usuário. */
async function empresasLiberadas(req, transaction = null) {
    const lista = await vinculos.empresasDaIntegracao(transaction);
    const saida = [];
    for (const e of lista) if (await filiais.liberada(req, e.empresa)) saida.push(e);
    return saida;
}

async function montarResposta(tipo, reg, empresas) {
    const mapa = await vinculos.vinculos(tipo, reg.codigo, empresas.map((e) => e.empresa));
    return {
        tipo, id: Number(reg.codigo), descricao: reg.descricao || '', ativo: reg.ativo,
        ...(tipo === 'produto' ? { grade: Number(reg.grade) || null } : {}),
        empresas: empresas.map((e) => ({
            empresa_id: e.empresa, empresa_nome: e.nome, integracao_ativa: e.ativo ? 'S' : 'N', processado_por: e.processado_por,
            ...mapa.get(e.empresa),
        })),
    };
}

module.exports.vinculos = async function (req, res) {
    try {
        if (!await pode(req, 'consultar')) return semPermissao(res, 'consultar o vínculo com a SIS eCommerce', 'consultar');
        const tipo = tipoDe(req, res);
        if (!tipo) return;
        const reg = await vinculos.registro(tipo, req.params.id);
        if (!reg) return res.status(404).json({ message: `${vinculos.ARTIGO[tipo].replace(/^./, (c) => c.toUpperCase())} ${req.params.id} não foi encontrad${tipo === 'grade' ? 'a' : 'o'}.` });
        res.json({ ...(await montarResposta(tipo, reg, await empresasLiberadas(req))), pode_alterar: await pode(req, 'vincular'), pode_enviar: await pode(req, 'enviar') });
    } catch (erro) { erroInterno(res, 'vinculos', erro, 'Erro ao consultar o vínculo com a SIS eCommerce.'); }
};

module.exports.salvarVinculos = async function (req, res) {
    if (!await pode(req, 'vincular')) return semPermissao(res, 'alterar o vínculo com a SIS eCommerce', 'vincular');
    try {
        const tipo = tipoDe(req, res);
        if (!tipo) return;
        const reg = await vinculos.registro(tipo, req.params.id);
        if (!reg) return res.status(404).json({ message: `${vinculos.ARTIGO[tipo].replace(/^./, (c) => c.toUpperCase())} ${req.params.id} não foi encontrad${tipo === 'grade' ? 'a' : 'o'}.` });
        const liberadas = await empresasLiberadas(req);
        if (!liberadas.length) return res.status(409).json({ message: 'Nenhuma empresa liberada para você tem a integração SIS eCommerce (Parâmetros > Integrações > SIS eCommerce).' });
        const { empresas, erros } = vinculos.validar(req.body || {}, liberadas.map((e) => e.empresa));
        if (erros.length) return res.status(422).json({ message: `Corrija antes de gravar:<br>${erros.join('<br>')}`, erros });
        const usados = await vinculos.codigosEmUso(tipo, reg.codigo, empresas);
        if (usados.length) {
            const lista = usados.map((u) => `Empresa ${u.empresa}: o código ${u.codigo} já é d${tipo === 'grade' ? 'a grade' : 'o ' + tipo} ${u.registro}${u.descricao ? ` (${u.descricao})` : ''}`);
            return res.status(422).json({ message: `Código da loja já usado por outro registro na mesma empresa (cada código da loja aponta para um só ${tipo} do MaestriaTech):<br>${lista.join('<br>')}`, erros: lista, usados });
        }
        const nomes = new Map(liberadas.map((e) => [e.empresa, e.nome]));
        const ids = empresas.map((e) => e.empresa);
        const antes = await vinculos.vinculos(tipo, reg.codigo, ids);
        const db = require('../../databases/sq_principal');
        // Grade: "aplicar aos produtos da grade" leva o "integrar" de cada empresa aos produtos dela (como a pergunta do desktop)
        const aplicarProdutos = tipo === 'grade' && String((req.body || {}).aplicar_produtos || '').toUpperCase() === 'S';
        let produtosMarcados = 0;
        await db.transaction(async (t) => {
            await vinculos.gravar(tipo, reg.codigo, empresas, t);
            if (aplicarProdutos) produtosMarcados = await vinculos.marcarProdutosDaGrade(reg.codigo, empresas, t);
        });
        const depois = await vinculos.vinculos(tipo, reg.codigo, ids);
        const a = vinculos.paraLog(antes, nomes);
        const d = vinculos.paraLog(depois, nomes);
        const T = vinculos.TIPOS[tipo];
        await auditoria.registrar(req, {
            tabela: T.tabelaLog, entidade: T.entidade, registroId: Number(reg.codigo), acao: 'A', antes: a.valores, depois: d.valores, rotulos: { ...a.rotulos, ...d.rotulos },
            descricao: `${reg.descricao || reg.codigo}: vínculo com a SIS eCommerce${aplicarProdutos ? ` (aplicado a ${produtosMarcados} produto(s) da grade)` : ''}`,
        });
        res.json({ message: `Vínculo com a SIS eCommerce gravado${aplicarProdutos ? `; "integrar" aplicado a ${produtosMarcados} produto(s) da grade` : ''}.`, ...(await montarResposta(tipo, reg, liberadas)) });
    } catch (erro) { erroInterno(res, 'salvarVinculos', erro, 'Erro ao gravar o vínculo com a SIS eCommerce.'); }
};

/**
 * "Enviar agora" (Mais ações > SIS eCommerce): põe na fila o estoque e o preço do produto (ou de cada variação da grade)
 * em cada empresa liberada, com a integração ligada e em que o produto está marcado. Nas empresas processadas pelo SAX
 * desktop a pendência fica para ele, como sempre.
 */
module.exports.enviarVinculo = async function (req, res) {
    if (!await pode(req, 'enviar')) return semPermissao(res, 'enviar à SIS eCommerce', 'enviar');
    try {
        const tipo = tipoDe(req, res);
        if (!tipo) return;
        if (tipo === 'padronizado') return res.status(422).json({ message: 'O serviço padronizado não tem estoque nem preço enviados à SIS eCommerce: ele só é usado para ler os itens dos pedidos da loja.', erros: ['Tipo não enviado.'] });
        const reg = await vinculos.registro(tipo, req.params.id);
        if (!reg) return res.status(404).json({ message: `${vinculos.ARTIGO[tipo].replace(/^./, (c) => c.toUpperCase())} ${req.params.id} não foi encontrad${tipo === 'grade' ? 'a' : 'o'}.` });
        const { QueryTypes } = require('sequelize');
        const B = (n) => require('../../utils/banco_empresa').banco(n);
        const produtos = tipo === 'produto' ? [Number(reg.codigo)] : (await require('../../databases/sq_principal').query(`SELECT CODIGO AS c FROM ${B('publico')}.cad_prod WHERE GRADE = :g AND IFNULL(ATIVO, 'S') <> 'N'`,
            { type: QueryTypes.SELECT, replacements: { g: Number(reg.codigo) } })).map((l) => Number(l.c));
        const liberadas = (await empresasLiberadas(req)).filter((e) => e.ativo);
        if (!liberadas.length) return res.status(409).json({ message: 'Nenhuma empresa liberada para você tem a integração SIS eCommerce ligada (Parâmetros > Integrações > SIS eCommerce).' });
        const enviadas = [];
        for (const e of liberadas) {
            const ligados = [...(await require('../../services/integracao/sisecommerce/estoque').idsLigados(e.empresa, produtos)).keys()];
            if (!ligados.length) continue;
            const conf = await configuracao.configuracao(e.empresa);
            const r = await fila.enfileirarProdutos(conf, ligados);
            enviadas.push({ empresa: e.empresa, produtos: ligados.length, estoque: r.estoque, preco: r.preco, por: e.processado_por });
        }
        if (!enviadas.length) {
            return res.status(409).json({ message: `${vinculos.ARTIGO[tipo].replace(/^./, (c) => c.toUpperCase())} ${reg.codigo} não está marcad${tipo === 'grade' ? 'a' : 'o'} para a SIS eCommerce (com código da loja) em nenhuma empresa liberada para você. Marque em Mais ações > SIS eCommerce.` });
        }
        await auditoria.logDesktop(req, '5', `SIS ECOMMERCE: ${tipo.toUpperCase()} ${reg.codigo} POSTO NA FILA PELO MaestriaTech (EMPRESA(S) ${enviadas.map((e) => e.empresa).join(',')})`).catch(() => {});
        const desktop = enviadas.filter((e) => e.por === 'DESKTOP').map((e) => e.empresa);
        res.json({
            message: `Estoque e preço d${tipo === 'grade' ? 'a grade' : 'o produto'} ${reg.codigo} na fila da SIS eCommerce da(s) empresa(s) ${enviadas.map((e) => e.empresa).join(', ')}: vão à loja nos próximos minutos${desktop.length ? ` (empresa(s) ${desktop.join(', ')}: pelo MaestriaTech desktop)` : ''}.`,
            empresas: enviadas,
        });
    } catch (erro) { erroInterno(res, 'enviarVinculo', erro, 'Erro ao pôr na fila da SIS eCommerce.'); }
};

module.exports.PERMISSOES = PERMISSOES;
