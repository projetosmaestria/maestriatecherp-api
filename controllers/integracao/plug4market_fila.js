const helper = require('../../utils/helper.util');
const auditoria = require('../../utils/auditoria');
const filiais = require('../../utils/filiais_usuario');
const configuracao = require('../../services/integracao/plug4market/configuracao');
const fila = require('../../services/integracao/plug4market/fila');

/*
 * Xkey Marketplace (Plug4Market) — fila de envio pela web (etapa 3): estoque, preço, confirmação, nota (com a etiqueta),
 * rastreio e entrega. Pendências da tabela do desktop pendencias_integracao com API = 'PLUG4MARKET', da empresa
 * (liberada ao usuário). Botões do desktop (Integrações SAX): "Dados Xkey Marketplace" (433.74), "Pedidos Xkey
 * Marketplace" (433.75) e "Excluir" (433.76).
 *
 *   GET    /integracao/plug4market/empresa/:id/fila                 lista (situacao, objeto, busca, offset, limit)   1014.01
 *   POST   /integracao/plug4market/empresa/:id/fila/reenviar        { ids } envia agora, mesmo as esgotadas          433.74
 *   POST   /integracao/plug4market/empresa/:id/fila/enviar          varredura do retorno + fila da empresa            433.74
 *   POST   /integracao/plug4market/empresa/:id/sincronizar          "Sincronizar agora": pedidos (com 433.75) e depois
 *                                                                   a fila (a mesma rodada da rotina)                 433.74
 *   DELETE /integracao/plug4market/empresa/:id/fila                 { ids } exclui (tudo ou nada)                     433.76
 */

const CAMINHO_1014 = 'Cadastros &gt; Colaboradores &gt; Busque o Vendedor &gt; Coluna de Ações &gt; Permissões de Acesso &gt; Aba Venda e Faturamento &gt; Supervisor &gt; 1014 - Parâmetros das integrações';
const CAMINHO_433 = 'Cadastros &gt; Colaboradores &gt; Busque o Vendedor &gt; Coluna de Ações &gt; Permissões de Acesso &gt; Aba Venda e Faturamento &gt; Configurações &gt; 433 - Integrações MaestriaTech';
const PERMISSOES = {
    consultar: { codigos: ['1014.01'], caminho: `${CAMINHO_1014} &gt; Marcar Consultar (1014.01)` },
    enviar: { codigos: ['433.74'], caminho: `${CAMINHO_433} &gt; Marcar Sincronizar Dados Plug4Market (433.74)` },
    pedidos: { codigos: ['433.75'], caminho: `${CAMINHO_433} &gt; Marcar Sincronizar Pedidos Plug4Market (433.75)` },
    excluir: { codigos: ['433.76'], caminho: `${CAMINHO_433} &gt; Marcar Excluir Pendências Plug4Market (433.76)` },
};
const NAO_LIBERADA = 'Empresa não encontrada ou não liberada para você (Cadastros > Colaboradores > Liberação de filial).';
const LOG = {
    tabela: 'pendencias_integracao', entidade: 'MaestriaTech Marketplace: pendência de envio',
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
    console.error(`Erro em plug4market_fila.${onde}:`, erro && erro.message);
    res.status(500).json({ message: mensagem });
}

/** A empresa processa pela web? Senão 409 (a fila é do desktop). */
async function confDaWeb(res, empresa) {
    const conf = await configuracao.configuracao(empresa);
    if (!conf || !conf.ativo || conf.processadoPor !== 'WEB') {
        res.status(409).json({ message: 'A integração MaestriaTech Marketplace desta empresa está desligada ou é processada pelo MaestriaTech desktop: a fila é enviada por lá (Integrações MaestriaTech).' });
        return null;
    }
    return conf;
}

module.exports.listar = async function (req, res) {
    try {
        if (!await pode(req, 'consultar')) return semPermissao(res, 'consultar a fila do MaestriaTech Marketplace', 'consultar');
        const empresa = await empresaLiberada(req);
        if (!empresa) return res.status(404).json({ message: NAO_LIBERADA });
        res.json(await fila.listar(empresa, req.query || {}));
    } catch (erro) { erroInterno(res, 'listar', erro, 'Erro ao consultar a fila do MaestriaTech Marketplace.'); }
};

module.exports.reenviar = async function (req, res) {
    if (!await pode(req, 'enviar')) return semPermissao(res, 'enviar as pendências do MaestriaTech Marketplace', 'enviar');
    try {
        const empresa = await empresaLiberada(req);
        if (!empresa) return res.status(404).json({ message: NAO_LIBERADA });
        const ids = lerIds(req.body);
        if (!ids.length) return res.status(422).json({ message: 'Escolha as pendências a enviar.', erros: ['Escolha as pendências a enviar.'] });
        const linhas = await fila.linhasDaEmpresa(empresa, ids);
        if (linhas.length !== ids.length) return res.status(404).json({ message: 'Alguma pendência não existe mais (já foi enviada ou excluída). Atualize a lista.' });
        const catalogo = linhas.filter((l) => !fila.OBJETOS_WEB.includes(l.objeto));
        if (catalogo.length) {
            return res.status(409).json({ message: `Nada foi enviado: ${catalogo.length} pendência(s) (${[...new Set(catalogo.map((l) => fila.NOMES_OBJETO[l.objeto] || l.objeto))].join(', ')}) do catálogo ainda são enviadas pelo MaestriaTech desktop. Desmarque-as.`, ids: catalogo.map((l) => Number(l.id)) });
        }
        if (!await confDaWeb(res, empresa)) return;
        const r = await fila.processar({ empresaId: empresa, ids, manual: true, req });
        if (r.ocupado) return res.status(409).json({ message: 'A fila do MaestriaTech Marketplace está sendo enviada agora pela rotina automática. Tente de novo em instantes.' });
        await auditoria.logDesktop(req, '5', `PENDENCIAS PLUG4MARKET REENVIADAS PELO MaestriaTech (EMPRESA ${empresa}): ${ids.join(',')} - ${r.enviadas} ENVIADA(S), ${r.erros} COM ERRO`.slice(0, 1000)).catch(() => {});
        res.json({ message: `${r.enviadas} de ${r.processadas} pendência(s) enviada(s).`, ...r });
    } catch (erro) { erroInterno(res, 'reenviar', erro, 'Erro ao enviar as pendências do MaestriaTech Marketplace.'); }
};

module.exports.enviar = async function (req, res) {
    if (!await pode(req, 'enviar')) return semPermissao(res, 'enviar a fila do MaestriaTech Marketplace', 'enviar');
    try {
        const empresa = await empresaLiberada(req);
        if (!empresa) return res.status(404).json({ message: NAO_LIBERADA });
        const conf = await confDaWeb(res, empresa);
        if (!conf) return;
        const r = await fila.rodada(conf, { pedidos: false, req });
        if (r.fila.ocupado) return res.status(409).json({ message: 'A fila do MaestriaTech Marketplace está sendo enviada agora pela rotina automática. Tente de novo em instantes.' });
        res.json({ message: `${r.fila.enviadas} enviada(s), ${r.fila.erros} com erro, ${r.fila.aguardando} aguardando${r.fila.processadas ? '' : ' (nada a enviar agora)'}.`, varredura: r.varredura, ...r.fila });
    } catch (erro) { erroInterno(res, 'enviar', erro, 'Erro ao enviar a fila do MaestriaTech Marketplace.'); }
};

/** "Sincronizar agora": a mesma rodada da rotina — pedidos (só com a 433.75) antes do estoque, varredura e fila. */
module.exports.sincronizar = async function (req, res) {
    if (!await pode(req, 'enviar')) return semPermissao(res, 'sincronizar os dados com o MaestriaTech Marketplace', 'enviar');
    try {
        const empresa = await empresaLiberada(req);
        if (!empresa) return res.status(404).json({ message: NAO_LIBERADA });
        const conf = await confDaWeb(res, empresa);
        if (!conf) return;
        const comPedidos = await pode(req, 'pedidos');
        const r = await fila.rodada(conf, { pedidos: comPedidos, req });
        if (r.fila.ocupado) return res.status(409).json({ message: 'A fila do MaestriaTech Marketplace está sendo enviada agora pela rotina automática. Tente de novo em instantes.' });
        const partes = [];
        if (r.pedidos && r.pedidos.erro) partes.push(`Pedidos: ${r.pedidos.erro}`);
        else if (r.pedidos) partes.push(`Pedidos: ${r.pedidos.lidos} lido(s), ${r.pedidos.importados} importado(s), ${r.pedidos.ja_importados} já importado(s) antes, ${r.pedidos.com_erro} com erro`);
        else partes.push(comPedidos ? 'Pedidos: importação desligada na integração' : 'Pedidos: não lidos (falta a permissão 433.75)');
        partes.push(`Fila: ${r.fila.enviadas} enviada(s), ${r.fila.erros} com erro, ${r.fila.aguardando} aguardando`);
        await auditoria.logDesktop(req, '5', `MaestriaTech Marketplace: SINCRONIZADO PELO MaestriaTech (EMPRESA ${empresa}). ${partes.join('. ')}`.slice(0, 1000)).catch(() => {});
        res.json({ message: `${partes.join('. ')}.`, ...r });
    } catch (erro) { erroInterno(res, 'sincronizar', erro, 'Erro ao sincronizar com o MaestriaTech Marketplace.'); }
};

module.exports.excluir = async function (req, res) {
    if (!await pode(req, 'excluir')) return semPermissao(res, 'excluir pendências do MaestriaTech Marketplace', 'excluir');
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
        await auditoria.logDesktop(req, '5', `PENDENCIAS PLUG4MARKET EXCLUIDAS MANUALMENTE PELO MaestriaTech (EMPRESA ${empresa}): ${ids.join(',')}`.slice(0, 1000)).catch(() => {});
        res.json({ message: `${linhas.length} pendência(s) excluída(s).` });
    } catch (erro) { erroInterno(res, 'excluir', erro, 'Erro ao excluir as pendências do MaestriaTech Marketplace.'); }
};

module.exports.PERMISSOES = PERMISSOES;
