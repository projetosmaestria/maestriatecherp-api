const helper = require('../../utils/helper.util');
const auditoria = require('../../utils/auditoria');
const filiais = require('../../utils/filiais_usuario');
const configuracao = require('../../services/integracao/tray/configuracao');
const fila = require('../../services/integracao/tray/fila');
const vinculos = require('../../services/integracao/tray/vinculos');

/*
 * Integração Tray — fila de envio à loja (cadastro, fotos, estoque, preço, nota e rastreio) e
 * vínculos de produto, grade e kit com a loja por empresa (Mais ações > Tray).
 * Pendências da tabela do desktop pendencias_integracao com API = 'TRAY', da empresa (liberada ao usuário).
 *
 *   GET    /integracao/tray/empresa/:id/fila               lista (situacao, objeto, busca, offset, limit)   1014.01 / 315.01
 *   POST   /integracao/tray/empresa/:id/fila/reenviar      { ids } envia agora, mesmo as esgotadas          433.77
 *   POST   /integracao/tray/empresa/:id/fila/enviar        envia agora a fila da empresa                     433.77
 *   POST   /integracao/tray/empresa/:id/fila/conferir      põe na fila estoque e preço de todos os ligados   433.77
 *   DELETE /integracao/tray/empresa/:id/fila               { ids } exclui (tudo ou nada)                     433.79
 *   GET    /integracao/tray/vinculos/:tipo/:id             vínculos por empresa (produto|grade|padronizado)  1014.01 / 315.01
 *   PUT    /integracao/tray/vinculos/:tipo/:id             grava as empresas enviadas (tudo ou nada)         1014.03 / 315.03 / 433.77
 *   POST   /integracao/tray/vinculos/:tipo/:id/enviar      põe cadastro, estoque e preço na fila             433.77
 */

const CAMINHO_1014 = 'Cadastros &gt; Colaboradores &gt; Busque o Vendedor &gt; Coluna de Ações &gt; Permissões de Acesso &gt; Aba Venda e Faturamento &gt; Supervisor &gt; 1014 - Parâmetros das integrações';
const CAMINHO_433 = 'Cadastros &gt; Colaboradores &gt; Busque o Vendedor &gt; Coluna de Ações &gt; Permissões de Acesso &gt; Aba Venda e Faturamento &gt; Configurações &gt; 433 - Integrações MaestriaTech';
const PERMISSOES = {
    consultar: { codigos: ['1014.01', '315.01'], caminho: `${CAMINHO_1014} &gt; Marcar Consultar (1014.01)` },
    enviar: { codigos: ['433.77'], caminho: `${CAMINHO_433} &gt; Marcar Integrar Objetos Tray (433.77)` },
    excluir: { codigos: ['433.79'], caminho: `${CAMINHO_433} &gt; Marcar Excluir Pendências Tray (433.79)` },
    vincular: { codigos: ['1014.03', '315.03', '433.77'], caminho: `${CAMINHO_1014} &gt; Marcar Alterar (1014.03) — ou ${CAMINHO_433} &gt; Marcar Integrar Objetos Tray (433.77)` },
};
const NAO_LIBERADA = 'Empresa não encontrada ou não liberada para você (Cadastros > Colaboradores > Liberação de filial).';
const OCUPADA = 'A fila da Tray está sendo enviada agora pela rotina automática. Tente de novo em instantes.';
const LOG = {
    tabela: 'pendencias_integracao', entidade: 'Tray: pendência de envio',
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
    console.error(`Erro em tray_fila.${onde}:`, erro && erro.message);
    res.status(500).json({ message: mensagem });
}

/** A empresa processa pela web? Senão 409 (a fila é do desktop). */
async function confDaWeb(res, empresa) {
    const conf = await configuracao.configuracao(empresa);
    if (!conf || !conf.ativo || conf.processadoPor !== 'WEB') {
        res.status(409).json({ message: 'A integração Tray desta empresa está desligada ou é processada pelo MaestriaTech desktop: a fila é enviada por lá (Integrações MaestriaTech).' });
        return null;
    }
    return conf;
}

// ------------------------------------------------------------------------------------------------ fila

module.exports.listar = async function (req, res) {
    try {
        if (!await pode(req, 'consultar')) return semPermissao(res, 'consultar a fila da Tray', 'consultar');
        const empresa = await empresaLiberada(req);
        if (!empresa) return res.status(404).json({ message: NAO_LIBERADA });
        res.json(await fila.listar(empresa, req.query || {}));
    } catch (erro) { erroInterno(res, 'listar', erro, 'Erro ao consultar a fila da Tray.'); }
};

module.exports.reenviar = async function (req, res) {
    if (!await pode(req, 'enviar')) return semPermissao(res, 'enviar as pendências da Tray', 'enviar');
    try {
        const empresa = await empresaLiberada(req);
        if (!empresa) return res.status(404).json({ message: NAO_LIBERADA });
        const ids = lerIds(req.body);
        if (!ids.length) return res.status(422).json({ message: 'Escolha as pendências a enviar.', erros: ['Escolha as pendências a enviar.'] });
        const linhas = await fila.linhasDaEmpresa(empresa, ids);
        if (linhas.length !== ids.length) return res.status(404).json({ message: 'Alguma pendência não existe mais (já foi enviada ou excluída). Atualize a lista: nada foi enviado.' });
        const fora = linhas.filter((l) => !fila.OBJETOS_WEB.includes(l.objeto));
        if (fora.length) {
            return res.status(409).json({ message: `Nada foi enviado: ${fora.length} pendência(s) (${[...new Set(fora.map((l) => fila.NOMES_OBJETO[l.objeto] || l.objeto))].join(', ')}) não são enviadas pela integração Tray (nem pelo MaestriaTech desktop). Desmarque-as ou exclua-as.`, ids: fora.map((l) => l.id) });
        }
        if (!await confDaWeb(res, empresa)) return;
        const r = await fila.processar({ empresaId: empresa, ids, manual: true, req });
        if (r.ocupado) return res.status(409).json({ message: OCUPADA });
        await auditoria.logDesktop(req, '5', `PENDENCIAS TRAY REENVIADAS PELO MaestriaTech (EMPRESA ${empresa}): ${ids.join(',')} - ${r.enviadas} ENVIADA(S), ${r.erros} COM ERRO`.slice(0, 1000)).catch(() => {});
        res.json({ message: `${r.enviadas} de ${r.processadas} pendência(s) enviada(s).`, ...r });
    } catch (erro) { erroInterno(res, 'reenviar', erro, 'Erro ao enviar as pendências da Tray.'); }
};

module.exports.enviar = async function (req, res) {
    if (!await pode(req, 'enviar')) return semPermissao(res, 'enviar a fila da Tray', 'enviar');
    try {
        const empresa = await empresaLiberada(req);
        if (!empresa) return res.status(404).json({ message: NAO_LIBERADA });
        const conf = await confDaWeb(res, empresa);
        if (!conf) return;
        const r = await fila.processar({ empresaId: empresa, req });
        if (r.ocupado) return res.status(409).json({ message: OCUPADA });
        res.json({ message: `${r.enviadas} enviada(s), ${r.erros} com erro${r.processadas ? '' : ' (nada a enviar agora)'}.`, ...r });
    } catch (erro) { erroInterno(res, 'enviar', erro, 'Erro ao enviar a fila da Tray.'); }
};

module.exports.conferir = async function (req, res) {
    if (!await pode(req, 'enviar')) return semPermissao(res, 'enviar o estoque e o preço à Tray', 'enviar');
    try {
        const empresa = await empresaLiberada(req);
        if (!empresa) return res.status(404).json({ message: NAO_LIBERADA });
        const conf = await confDaWeb(res, empresa);
        if (!conf) return;
        const r = await fila.conferir(conf);
        await auditoria.logDesktop(req, '5', `TRAY: ESTOQUE E PRECO DE TODOS OS PRODUTOS POSTOS NA FILA PELO MaestriaTech (EMPRESA ${empresa}): ${r.estoque} ESTOQUE(S), ${r.preco} PRECO(S)`).catch(() => {});
        res.json({ message: `${r.estoque} estoque(s) e ${r.preco} preço(s) na fila: a loja recebe nos próximos minutos.`, ...r });
    } catch (erro) { erroInterno(res, 'conferir', erro, 'Erro ao pôr o estoque e o preço na fila.'); }
};

module.exports.excluir = async function (req, res) {
    if (!await pode(req, 'excluir')) return semPermissao(res, 'excluir pendências da Tray', 'excluir');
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
    } catch (erro) { erroInterno(res, 'excluir', erro, 'Erro ao excluir as pendências da Tray.'); }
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
        if (!await pode(req, 'consultar')) return semPermissao(res, 'consultar o vínculo com a Tray', 'consultar');
        const tipo = tipoDe(req, res);
        if (!tipo) return;
        const reg = await vinculos.registro(tipo, req.params.id);
        if (!reg) return res.status(404).json({ message: `${vinculos.ARTIGO[tipo].replace(/^./, (c) => c.toUpperCase())} ${req.params.id} não foi encontrad${tipo === 'grade' ? 'a' : 'o'}.` });
        res.json({ ...(await montarResposta(tipo, reg, await empresasLiberadas(req))), pode_alterar: await pode(req, 'vincular'), pode_enviar: await pode(req, 'enviar') });
    } catch (erro) { erroInterno(res, 'vinculos', erro, 'Erro ao consultar o vínculo com a Tray.'); }
};

module.exports.salvarVinculos = async function (req, res) {
    if (!await pode(req, 'vincular')) return semPermissao(res, 'alterar o vínculo com a Tray', 'vincular');
    try {
        const tipo = tipoDe(req, res);
        if (!tipo) return;
        const reg = await vinculos.registro(tipo, req.params.id);
        if (!reg) return res.status(404).json({ message: `${vinculos.ARTIGO[tipo].replace(/^./, (c) => c.toUpperCase())} ${req.params.id} não foi encontrad${tipo === 'grade' ? 'a' : 'o'}.` });
        const liberadas = await empresasLiberadas(req);
        if (!liberadas.length) return res.status(409).json({ message: 'Nenhuma empresa liberada para você tem a integração Tray (Parâmetros > Integrações > Tray).' });
        const { empresas, erros } = vinculos.validar(req.body || {}, liberadas.map((e) => e.empresa), tipo);
        const ids = empresas.map((e) => e.empresa);
        if (erros.length) return res.status(422).json({ message: `Corrija antes de gravar:<br>${erros.join('<br>')}`, erros });
        const antes = await vinculos.vinculos(tipo, reg.codigo, ids);
        const usados = await vinculos.codigosEmUso(tipo, reg.codigo, empresas, antes);
        if (usados.length) {
            const lista = usados.map((u) => `Empresa ${u.empresa}: o código ${u.codigo} já é d${vinculos.ARTIGO[u.tipo]} ${u.registro}${u.descricao ? ` (${u.descricao})` : ''}`);
            return res.status(422).json({ message: `Código da loja já usado por outro registro na mesma empresa (cada código da loja aponta para um só registro do MaestriaTech):<br>${lista.join('<br>')}`, erros: lista, usados });
        }
        const nomes = new Map(liberadas.map((e) => [e.empresa, e.nome]));
        const db = require('../../databases/sq_principal');
        // Grade: "aplicar aos produtos da grade" leva o "integrar" e o "ativo" de cada empresa aos produtos dela (como a pergunta do desktop)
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
            descricao: `${reg.descricao || reg.codigo}: vínculo com a Tray${aplicarProdutos ? ` (aplicado a ${produtosMarcados} produto(s) da grade)` : ''}`,
        });
        res.json({ message: `Vínculo com a Tray gravado${aplicarProdutos ? `; aplicado a ${produtosMarcados} produto(s) da grade` : ''}.`, ...(await montarResposta(tipo, reg, liberadas)) });
    } catch (erro) { erroInterno(res, 'salvarVinculos', erro, 'Erro ao gravar o vínculo com a Tray.'); }
};

/**
 * "Enviar agora" (Mais ações > Tray): põe na fila o cadastro, as fotos, o estoque e o preço do produto (da grade: o dela e o
 * das variações; do kit: estoque e preço) em cada empresa liberada, com a integração ligada e em que o registro está
 * marcado. Nas empresas processadas pelo SAX desktop a pendência fica para ele, como sempre.
 */
module.exports.enviarVinculo = async function (req, res) {
    if (!await pode(req, 'enviar')) return semPermissao(res, 'enviar à Tray', 'enviar');
    try {
        const tipo = tipoDe(req, res);
        if (!tipo) return;
        const reg = await vinculos.registro(tipo, req.params.id);
        if (!reg) return res.status(404).json({ message: `${vinculos.ARTIGO[tipo].replace(/^./, (c) => c.toUpperCase())} ${req.params.id} não foi encontrad${tipo === 'grade' ? 'a' : 'o'}.` });
        const liberadas = (await empresasLiberadas(req)).filter((e) => e.ativo);
        if (!liberadas.length) return res.status(409).json({ message: 'Nenhuma empresa liberada para você tem a integração Tray ligada (Parâmetros > Integrações > Tray).' });
        const enviadas = [];
        for (const e of liberadas) {
            const conf = await configuracao.configuracao(e.empresa);
            const anuncios = require('../../services/integracao/tray/anuncios');
            const doRegistro = await anuncios.ler(e.empresa, tipo, [Number(reg.codigo)]);
            const variacoes = tipo === 'grade' ? [...(await anuncios.ler(e.empresa, 'produto', await vinculos.produtosDaGrade(reg.codigo))).keys()] : [];
            if (!doRegistro.size && !variacoes.length) continue;
            const r = { cadastro: 0, estoque: 0, preco: 0, foto: 0 };
            const por = async (campo, ligado, objeto, ids) => { if (ligado && ids.length) r[campo] += await fila.inserir(e.empresa, objeto, ids); };
            if (tipo === 'padronizado') {
                // O kit em estoque é novidade da web: o desktop não conhece esse envio
                await por('estoque', conf.integrarEstoque && e.processado_por === 'WEB', 'ESTOQUE_PADRONIZADO', [reg.codigo]);
                await por('preco', conf.integrarPreco, 'PRECO_PADRONIZADO', [reg.codigo]);
            } else {
                if (tipo === 'grade' && doRegistro.size) {
                    await por('cadastro', conf.integrarProduto, 'GRADE', [reg.codigo]);
                    await por('foto', conf.integrarFoto, 'FOTO_GRADE', [reg.codigo]);
                }
                const x = await fila.enfileirarProdutos(conf, tipo === 'grade' ? variacoes : [Number(reg.codigo)], { cadastro: true, foto: true });
                r.cadastro += x.produto; r.foto += x.foto; r.estoque += x.estoque; r.preco += x.preco;
            }
            enviadas.push({ empresa: e.empresa, produtos: tipo === 'grade' ? variacoes.length : 1, ...r, por: e.processado_por });
        }
        if (!enviadas.length) {
            return res.status(409).json({ message: `${vinculos.ARTIGO[tipo].replace(/^./, (c) => c.toUpperCase())} ${reg.codigo} não está marcad${tipo === 'grade' ? 'a' : 'o'} para a Tray em nenhuma empresa liberada para você. Marque em Mais ações > Tray.` });
        }
        await auditoria.logDesktop(req, '5', `TRAY: ${tipo.toUpperCase()} ${reg.codigo} POSTO NA FILA PELO MaestriaTech (EMPRESA(S) ${enviadas.map((e) => e.empresa).join(',')})`).catch(() => {});
        const desktop = enviadas.filter((e) => e.por === 'DESKTOP').map((e) => e.empresa);
        res.json({
            message: `${tipo === 'padronizado' ? 'Estoque e preço' : 'Cadastro, fotos, estoque e preço'} d${vinculos.ARTIGO[tipo]} ${reg.codigo} na fila da Tray da(s) empresa(s) ${enviadas.map((e) => e.empresa).join(', ')}: vão à loja nos próximos minutos${desktop.length ? ` (empresa(s) ${desktop.join(', ')}: pelo MaestriaTech desktop)` : ''}.`,
            empresas: enviadas,
        });
    } catch (erro) { erroInterno(res, 'enviarVinculo', erro, 'Erro ao pôr na fila da Tray.'); }
};

module.exports.PERMISSOES = PERMISSOES;
