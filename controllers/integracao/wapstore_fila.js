const helper = require('../../utils/helper.util');
const auditoria = require('../../utils/auditoria');
const filiais = require('../../utils/filiais_usuario');
const configuracao = require('../../services/integracao/wapstore/configuracao');
const fila = require('../../services/integracao/wapstore/fila');
const vinculos = require('../../services/integracao/wapstore/vinculos');

/*
 * Integração Wapstore — fila de envio à loja (cadastro, fotos, estoque, preço, nota, rastreio e postagem reversa) e
 * vínculo de produto, grade e kit com a loja (Mais ações > Wapstore).
 * Pendências da tabela do desktop pendencias_integracao com API = 'WAPSTORE', da empresa (liberada ao usuário).
 *
 *   GET    /integracao/wapstore/empresa/:id/fila               lista (situacao, objeto, busca, offset, limit)   1014.01 / 315.01
 *   POST   /integracao/wapstore/empresa/:id/fila/reenviar      { ids } envia agora, mesmo as esgotadas          433.35
 *   POST   /integracao/wapstore/empresa/:id/fila/enviar        envia agora a fila da empresa                     433.35
 *   POST   /integracao/wapstore/empresa/:id/fila/conferir      põe na fila estoque e preço de todos os ligados   433.35
 *   DELETE /integracao/wapstore/empresa/:id/fila               { ids } exclui (tudo ou nada)                     433.37
 *   GET    /integracao/wapstore/vinculos/:tipo/:id             vínculo do registro (produto|grade|padronizado)   1014.01 / 315.01
 *   PUT    /integracao/wapstore/vinculos/:tipo/:id             grava o que veio (tudo ou nada)                   1014.03 / 315.03 / 433.35
 *   POST   /integracao/wapstore/vinculos/:tipo/:id/enviar      põe cadastro, estoque e preço na fila             433.35
 */

const CAMINHO_1014 = 'Cadastros &gt; Colaboradores &gt; Busque o Vendedor &gt; Coluna de Ações &gt; Permissões de Acesso &gt; Aba Venda e Faturamento &gt; Supervisor &gt; 1014 - Parâmetros das integrações';
const CAMINHO_433 = 'Cadastros &gt; Colaboradores &gt; Busque o Vendedor &gt; Coluna de Ações &gt; Permissões de Acesso &gt; Aba Venda e Faturamento &gt; Configurações &gt; 433 - Integrações MaestriaTech';
const PERMISSOES = {
    consultar: { codigos: ['1014.01', '315.01'], caminho: `${CAMINHO_1014} &gt; Marcar Consultar (1014.01)` },
    enviar: { codigos: ['433.35'], caminho: `${CAMINHO_433} &gt; Marcar Integrar Objetos Wapstore (433.35)` },
    excluir: { codigos: ['433.37'], caminho: `${CAMINHO_433} &gt; Marcar Excluir Pendências Wapstore (433.37)` },
    vincular: { codigos: ['1014.03', '315.03', '433.35'], caminho: `${CAMINHO_1014} &gt; Marcar Alterar (1014.03) — ou ${CAMINHO_433} &gt; Marcar Integrar Objetos Wapstore (433.35)` },
};
const NAO_LIBERADA = 'Empresa não encontrada ou não liberada para você (Cadastros > Colaboradores > Liberação de filial).';
const OCUPADA = 'A fila da Wapstore está sendo enviada agora pela rotina automática. Tente de novo em instantes.';
const LOG = {
    tabela: 'pendencias_integracao', entidade: 'Wapstore: pendência de envio',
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
    console.error(`Erro em wapstore_fila.${onde}:`, erro && erro.message);
    res.status(500).json({ message: mensagem });
}

/** A empresa processa pela web? Senão 409 (a fila é do desktop). */
async function confDaWeb(res, empresa) {
    const conf = await configuracao.configuracao(empresa);
    if (!conf || !conf.ativo || conf.processadoPor !== 'WEB') {
        res.status(409).json({ message: 'A integração Wapstore desta empresa está desligada ou é processada pelo MaestriaTech desktop: a fila é enviada por lá (Integrações MaestriaTech).' });
        return null;
    }
    return conf;
}

// ------------------------------------------------------------------------------------------------ fila

module.exports.listar = async function (req, res) {
    try {
        if (!await pode(req, 'consultar')) return semPermissao(res, 'consultar a fila da Wapstore', 'consultar');
        const empresa = await empresaLiberada(req);
        if (!empresa) return res.status(404).json({ message: NAO_LIBERADA });
        res.json(await fila.listar(empresa, req.query || {}));
    } catch (erro) { erroInterno(res, 'listar', erro, 'Erro ao consultar a fila da Wapstore.'); }
};

module.exports.reenviar = async function (req, res) {
    if (!await pode(req, 'enviar')) return semPermissao(res, 'enviar as pendências da Wapstore', 'enviar');
    try {
        const empresa = await empresaLiberada(req);
        if (!empresa) return res.status(404).json({ message: NAO_LIBERADA });
        const ids = lerIds(req.body);
        if (!ids.length) return res.status(422).json({ message: 'Escolha as pendências a enviar.', erros: ['Escolha as pendências a enviar.'] });
        const linhas = await fila.linhasDaEmpresa(empresa, ids);
        if (linhas.length !== ids.length) return res.status(404).json({ message: 'Alguma pendência não existe mais (já foi enviada ou excluída). Atualize a lista: nada foi enviado.' });
        const fora = linhas.filter((l) => !fila.OBJETOS_WEB.includes(l.objeto));
        if (fora.length) {
            return res.status(409).json({ message: `Nada foi enviado: ${fora.length} pendência(s) (${[...new Set(fora.map((l) => fila.NOMES_OBJETO[l.objeto] || l.objeto))].join(', ')}) não são enviadas pela integração Wapstore (nem pelo MaestriaTech desktop). Desmarque-as ou exclua-as.`, ids: fora.map((l) => l.id) });
        }
        if (!await confDaWeb(res, empresa)) return;
        const r = await fila.processar({ empresaId: empresa, ids, manual: true, req });
        if (r.ocupado) return res.status(409).json({ message: OCUPADA });
        await auditoria.logDesktop(req, '5', `PENDENCIAS WAPSTORE REENVIADAS PELO MaestriaTech (EMPRESA ${empresa}): ${ids.join(',')} - ${r.enviadas} ENVIADA(S), ${r.erros} COM ERRO`.slice(0, 1000)).catch(() => {});
        res.json({ message: `${r.enviadas} de ${r.processadas} pendência(s) enviada(s).`, ...r });
    } catch (erro) { erroInterno(res, 'reenviar', erro, 'Erro ao enviar as pendências da Wapstore.'); }
};

module.exports.enviar = async function (req, res) {
    if (!await pode(req, 'enviar')) return semPermissao(res, 'enviar a fila da Wapstore', 'enviar');
    try {
        const empresa = await empresaLiberada(req);
        if (!empresa) return res.status(404).json({ message: NAO_LIBERADA });
        const conf = await confDaWeb(res, empresa);
        if (!conf) return;
        const r = await fila.processar({ empresaId: empresa, semEspera: true, req });
        if (r.ocupado) return res.status(409).json({ message: OCUPADA });
        res.json({ message: `${r.enviadas} enviada(s), ${r.erros} com erro${r.processadas ? '' : ' (nada a enviar agora)'}.`, ...r });
    } catch (erro) { erroInterno(res, 'enviar', erro, 'Erro ao enviar a fila da Wapstore.'); }
};

module.exports.conferir = async function (req, res) {
    if (!await pode(req, 'enviar')) return semPermissao(res, 'enviar o estoque e o preço à Wapstore', 'enviar');
    try {
        const empresa = await empresaLiberada(req);
        if (!empresa) return res.status(404).json({ message: NAO_LIBERADA });
        const conf = await confDaWeb(res, empresa);
        if (!conf) return;
        const r = await fila.conferir(conf);
        await auditoria.logDesktop(req, '5', `WAPSTORE: ESTOQUE E PRECO DE TODOS OS PRODUTOS POSTOS NA FILA PELO MaestriaTech (EMPRESA ${empresa}): ${r.estoque} ESTOQUE(S), ${r.preco} PRECO(S)`).catch(() => {});
        res.json({ message: `${r.estoque} estoque(s) e ${r.preco} preço(s) na fila: a loja recebe nos próximos minutos.`, ...r });
    } catch (erro) { erroInterno(res, 'conferir', erro, 'Erro ao pôr o estoque e o preço na fila.'); }
};

module.exports.excluir = async function (req, res) {
    if (!await pode(req, 'excluir')) return semPermissao(res, 'excluir pendências da Wapstore', 'excluir');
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
    } catch (erro) { erroInterno(res, 'excluir', erro, 'Erro ao excluir as pendências da Wapstore.'); }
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

const naoAchado = (tipo, id) => ({ message: `${vinculos.ARTIGO[tipo].replace(/^./, (c) => c.toUpperCase())} ${id} não foi encontrad${tipo === 'grade' ? 'a' : 'o'}.` });

async function lerTudo(tipo, reg, empresas) {
    return { fotos: await vinculos.fotos(tipo, reg.codigo), mapa: await vinculos.porEmpresa(tipo, reg.codigo, empresas.map((e) => e.empresa)) };
}
function montarResposta(tipo, reg, empresas, { fotos, mapa }) {
    return {
        tipo, id: reg.codigo, descricao: reg.descricao || '', ativo: reg.ativo, ...(tipo === 'produto' ? { grade: reg.grade || null } : {}),
        integrar: reg.integrar, destacar: reg.destacar, wapstore_id: reg.wapstore_id || null, sku: reg.sku, fotos,
        usa_reserva: !!vinculos.TIPOS[tipo].reserva, usa_categorias: !!vinculos.TIPOS[tipo].categorias,
        empresas: empresas.map((e) => ({ empresa_id: e.empresa, empresa_nome: e.nome, integracao_ativa: e.ativo ? 'S' : 'N', processado_por: e.processado_por, ...mapa.get(e.empresa) })),
    };
}

module.exports.vinculos = async function (req, res) {
    try {
        if (!await pode(req, 'consultar')) return semPermissao(res, 'consultar o vínculo com a Wapstore', 'consultar');
        const tipo = tipoDe(req, res);
        if (!tipo) return;
        const reg = await vinculos.registro(tipo, req.params.id);
        if (!reg) return res.status(404).json(naoAchado(tipo, req.params.id));
        const empresas = await empresasLiberadas(req);
        res.json({ ...montarResposta(tipo, reg, empresas, await lerTudo(tipo, reg, empresas)), pode_alterar: await pode(req, 'vincular'), pode_enviar: await pode(req, 'enviar') });
    } catch (erro) { erroInterno(res, 'vinculos', erro, 'Erro ao consultar o vínculo com a Wapstore.'); }
};

module.exports.salvarVinculos = async function (req, res) {
    if (!await pode(req, 'vincular')) return semPermissao(res, 'alterar o vínculo com a Wapstore', 'vincular');
    try {
        const tipo = tipoDe(req, res);
        if (!tipo) return;
        const reg = await vinculos.registro(tipo, req.params.id);
        if (!reg) return res.status(404).json(naoAchado(tipo, req.params.id));
        const liberadas = await empresasLiberadas(req);
        if (!liberadas.length) return res.status(409).json({ message: 'Nenhuma empresa liberada para você tem a integração Wapstore (Parâmetros > Integrações > Wapstore).' });
        const { dados, erros } = vinculos.validar(req.body, liberadas.map((e) => e.empresa), tipo);
        if (erros.length) return res.status(422).json({ message: `Corrija antes de gravar:<br>${erros.join('<br>')}`, erros });
        const antes = await lerTudo(tipo, reg, liberadas);
        if (dados.fotos && dados.fotos.some((f) => !antes.fotos.some((x) => x.codigo === f))) {
            const m = 'Alguma foto não é mais deste cadastro: abra a janela de novo.';
            return res.status(422).json({ message: m, erros: [m] });
        }
        const usados = await vinculos.codigoEmUso(tipo, reg, dados.wapstore_id);
        if (usados.length) {
            const lista = usados.map((u) => `O código ${dados.wapstore_id} já é d${vinculos.ARTIGO[u.tipo]} ${u.registro}${u.descricao ? ` (${u.descricao})` : ''}`);
            return res.status(422).json({ message: `Código da loja já usado por outro registro (cada código aponta para um só cadastro do MaestriaTech):<br>${lista.join('<br>')}`, erros: lista, usados });
        }
        const aplicar = tipo === 'grade' && String((req.body || {}).aplicar_produtos || '').toUpperCase() === 'S';
        let variacoes = 0;
        await require('../../databases/sq_principal').transaction(async (t) => {
            await vinculos.gravar(tipo, reg, dados, t);
            if (aplicar) variacoes = await vinculos.marcarProdutosDaGrade(reg.codigo, dados, t);
        });
        const novo = await vinculos.registro(tipo, reg.codigo);
        const depois = await lerTudo(tipo, novo, liberadas);
        const nomes = new Map(liberadas.map((e) => [e.empresa, e.nome]));
        const a = vinculos.paraLog(reg, antes.fotos, antes.mapa, nomes);
        const d = vinculos.paraLog(novo, depois.fotos, depois.mapa, nomes);
        const T = vinculos.TIPOS[tipo];
        await auditoria.registrar(req, {
            tabela: T.origem, entidade: T.entidade, registroId: reg.codigo, acao: 'A', antes: a.valores, depois: d.valores, rotulos: { ...a.rotulos, ...d.rotulos },
            descricao: `${reg.descricao || reg.codigo}: vínculo com a Wapstore${aplicar ? ` (aplicado a ${variacoes} variação(ões))` : ''}`,
        });
        res.json({ message: `Vínculo com a Wapstore gravado${aplicar ? `; aplicado a ${variacoes} variação(ões) da grade` : ''}.`, ...montarResposta(tipo, novo, liberadas, depois) });
    } catch (erro) { erroInterno(res, 'salvarVinculos', erro, 'Erro ao gravar o vínculo com a Wapstore.'); }
};

/**
 * "Enviar agora" (Mais ações > Wapstore): põe na fila o cadastro, as fotos, o estoque e o preço do produto (da grade: o dela e o
 * das variações marcadas; do kit: cadastro e fotos) em cada empresa liberada com a integração ligada. Nas empresas processadas
 * pelo SAX desktop a pendência fica para ele, como sempre.
 */
module.exports.enviarVinculo = async function (req, res) {
    if (!await pode(req, 'enviar')) return semPermissao(res, 'enviar à Wapstore', 'enviar');
    try {
        const tipo = tipoDe(req, res);
        if (!tipo) return;
        const reg = await vinculos.registro(tipo, req.params.id);
        if (!reg) return res.status(404).json(naoAchado(tipo, req.params.id));
        const liberadas = (await empresasLiberadas(req)).filter((e) => e.ativo);
        if (!liberadas.length) return res.status(409).json({ message: 'Nenhuma empresa liberada para você tem a integração Wapstore ligada (Parâmetros > Integrações > Wapstore).' });
        if (reg.integrar !== 'S') return res.status(409).json({ message: `${vinculos.ARTIGO[tipo].replace(/^./, (c) => c.toUpperCase())} ${reg.codigo} não está marcad${tipo === 'grade' ? 'a' : 'o'} para a Wapstore: ligue "Enviar à loja" e salve antes.` });
        const { ler } = require('../../services/integracao/wapstore/itens');
        const enviadas = [];
        for (const e of liberadas) {
            const conf = await configuracao.configuracao(e.empresa);
            const r = { cadastro: 0, estoque: 0, preco: 0, foto: 0 };
            const por = async (campo, ligado, objeto, ids) => { if (ligado && ids.length) r[campo] += await fila.inserir(e.empresa, objeto, ids); };
            if (tipo === 'padronizado') {
                await por('cadastro', conf.integrarKit, 'PADRONIZADO', [reg.codigo]);
                await por('foto', conf.integrarFoto, 'FOTO_PADRONIZADO', [reg.codigo]);
            } else {
                const variacoes = tipo === 'grade' ? [...(await ler(conf, 'produto', await vinculos.produtosDaGrade(reg.codigo))).values()].filter((p) => p.integrar).map((p) => p.codigo) : [];
                if (tipo === 'grade') {
                    await por('cadastro', conf.integrarGrade, 'GRADE', [reg.codigo]);
                    await por('foto', conf.integrarFoto, 'FOTO_GRADE', [reg.codigo]);
                }
                // O cadastro da grade já leva as variações
                const x = await fila.enfileirarProdutos(conf, tipo === 'grade' ? variacoes : [reg.codigo], { cadastro: tipo === 'produto', foto: true });
                r.cadastro += x.produto; r.foto += x.foto; r.estoque += x.estoque; r.preco += x.preco;
            }
            if (r.cadastro || r.estoque || r.preco || r.foto) enviadas.push({ empresa: e.empresa, ...r, por: e.processado_por });
        }
        if (!enviadas.length) return res.status(409).json({ message: 'Nada a enviar: os envios (cadastro, fotos, estoque e preço) estão desligados na integração Wapstore das empresas liberadas para você.' });
        await auditoria.logDesktop(req, '5', `WAPSTORE: ${tipo.toUpperCase()} ${reg.codigo} POSTO NA FILA PELO MaestriaTech (EMPRESA(S) ${enviadas.map((e) => e.empresa).join(',')})`).catch(() => {});
        const desktop = enviadas.filter((e) => e.por === 'DESKTOP').map((e) => e.empresa);
        const oque = [['cadastro', 'cadastro'], ['foto', 'fotos'], ['estoque', 'estoque'], ['preco', 'preço']].filter(([k]) => enviadas.some((e) => e[k])).map(([, n]) => n).join(', ').replace(/, ([^,]+)$/, ' e $1');
        res.json({
            message: `Na fila da Wapstore: ${oque} d${vinculos.ARTIGO[tipo]} ${reg.codigo}, na(s) empresa(s) ${enviadas.map((e) => e.empresa).join(', ')}. O envio leva poucos minutos${desktop.length ? ` (empresa(s) ${desktop.join(', ')}: pelo MaestriaTech desktop)` : ''}.`,
            empresas: enviadas,
        });
    } catch (erro) { erroInterno(res, 'enviarVinculo', erro, 'Erro ao pôr na fila da Wapstore.'); }
};

module.exports.PERMISSOES = PERMISSOES;
