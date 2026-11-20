const helper = require('../../utils/helper.util');
const auditoria = require('../../utils/auditoria');
const filiais = require('../../utils/filiais_usuario');
const configuracao = require('../../services/integracao/magento2/configuracao');
const fila = require('../../services/integracao/magento2/fila');
const retorno = require('../../services/integracao/magento2/retorno');

/*
 * Integração Magento 2 — fila de envio à loja (estoque, preço, nota/fatura, rastreio e cancelamento; etapas 3 a 5).
 * Pendências da tabela do desktop pendencias_integracao com API = 'MAGENTO2', da empresa (liberada ao usuário).
 *
 *   GET    /integracao/magento2/empresa/:id/fila                 lista (situacao, objeto, busca, offset, limit)   1014.01 / 315.01
 *   POST   /integracao/magento2/empresa/:id/fila/reenviar        { ids } envia agora, mesmo as esgotadas          433.68
 *   POST   /integracao/magento2/empresa/:id/fila/enviar          varre o retorno e envia a fila da empresa         433.68
 *   POST   /integracao/magento2/empresa/:id/fila/conferir        põe na fila estoque e preço de todos os ligados   433.68
 *   DELETE /integracao/magento2/empresa/:id/fila                 { ids } exclui (tudo ou nada)                     433.70
 */

const CAMINHO_1014 = 'Cadastros &gt; Colaboradores &gt; Busque o Vendedor &gt; Coluna de Ações &gt; Permissões de Acesso &gt; Aba Venda e Faturamento &gt; Supervisor &gt; 1014 - Parâmetros das integrações';
const CAMINHO_433 = 'Cadastros &gt; Colaboradores &gt; Busque o Vendedor &gt; Coluna de Ações &gt; Permissões de Acesso &gt; Aba Venda e Faturamento &gt; Configurações &gt; 433 - Integrações SAX';
const PERMISSOES = {
    consultar: { codigos: ['1014.01', '315.01'], caminho: `${CAMINHO_1014} &gt; Marcar Consultar (1014.01)` },
    enviar: { codigos: ['433.68'], caminho: `${CAMINHO_433} &gt; Marcar Sincronizar Dados Magento2 (433.68)` },
    excluir: { codigos: ['433.70'], caminho: `${CAMINHO_433} &gt; Marcar Excluir Pendências Magento2 (433.70)` },
};
const NAO_LIBERADA = 'Empresa não encontrada ou não liberada para você (Cadastros > Colaboradores > Liberação de filial).';
const LOG = {
    tabela: 'pendencias_integracao', entidade: 'Magento 2: pendência de envio',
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
    console.error(`Erro em magento2_fila.${onde}:`, erro && erro.message);
    res.status(500).json({ message: mensagem });
}

/** A empresa processa pela web? Senão 409 (a fila é do desktop). */
async function confDaWeb(res, empresa) {
    const conf = await configuracao.configuracao(empresa);
    if (!conf || !conf.ativo || conf.processadoPor !== 'WEB') {
        res.status(409).json({ message: 'A integração Magento 2 desta empresa está desligada ou é processada pelo SAX desktop: a fila é enviada por lá (Integrações SAX).' });
        return null;
    }
    return conf;
}

module.exports.listar = async function (req, res) {
    try {
        if (!await pode(req, 'consultar')) return semPermissao(res, 'consultar a fila do Magento 2', 'consultar');
        const empresa = await empresaLiberada(req);
        if (!empresa) return res.status(404).json({ message: NAO_LIBERADA });
        res.json(await fila.listar(empresa, req.query || {}));
    } catch (erro) { erroInterno(res, 'listar', erro, 'Erro ao consultar a fila do Magento 2.'); }
};

module.exports.reenviar = async function (req, res) {
    if (!await pode(req, 'enviar')) return semPermissao(res, 'enviar as pendências do Magento 2', 'enviar');
    try {
        const empresa = await empresaLiberada(req);
        if (!empresa) return res.status(404).json({ message: NAO_LIBERADA });
        const ids = lerIds(req.body);
        if (!ids.length) return res.status(422).json({ message: 'Escolha as pendências a enviar.', erros: ['Escolha as pendências a enviar.'] });
        const linhas = await fila.linhasDaEmpresa(empresa, ids);
        if (linhas.length !== ids.length) return res.status(404).json({ message: 'Alguma pendência não existe mais (já foi enviada ou excluída). Atualize a lista.' });
        const catalogo = linhas.filter((l) => !fila.OBJETOS_WEB.includes(l.objeto));
        if (catalogo.length) {
            return res.status(409).json({ message: `Nada foi enviado: ${catalogo.length} pendência(s) de catálogo (${[...new Set(catalogo.map((l) => fila.NOMES_OBJETO[l.objeto] || l.objeto))].join(', ')}) ainda não são enviadas pelo SAX Web. Desmarque-as.`, ids: catalogo.map((l) => l.id) });
        }
        if (!await confDaWeb(res, empresa)) return;
        const r = await fila.processar({ empresaId: empresa, ids, manual: true, req });
        if (r.ocupado) return res.status(409).json({ message: 'A fila do Magento 2 está sendo enviada agora pela rotina automática. Tente de novo em instantes.' });
        await auditoria.logDesktop(req, '5', `PENDENCIAS MAGENTO2 REENVIADAS PELO SAX WEB (EMPRESA ${empresa}): ${ids.join(',')} - ${r.enviadas} ENVIADA(S), ${r.erros} COM ERRO`.slice(0, 1000)).catch(() => {});
        res.json({ message: `${r.enviadas} de ${r.processadas} pendência(s) enviada(s).`, ...r });
    } catch (erro) { erroInterno(res, 'reenviar', erro, 'Erro ao enviar as pendências do Magento 2.'); }
};

module.exports.enviar = async function (req, res) {
    if (!await pode(req, 'enviar')) return semPermissao(res, 'enviar a fila do Magento 2', 'enviar');
    try {
        const empresa = await empresaLiberada(req);
        if (!empresa) return res.status(404).json({ message: NAO_LIBERADA });
        const conf = await confDaWeb(res, empresa);
        if (!conf) return;
        const v = await retorno.varrer(conf);
        const r = await fila.processar({ empresaId: empresa, req });
        if (r.ocupado) return res.status(409).json({ message: 'A fila do Magento 2 está sendo enviada agora pela rotina automática. Tente de novo em instantes.' });
        res.json({ message: `${r.enviadas} enviada(s), ${r.erros} com erro${r.processadas ? '' : ' (nada a enviar agora)'}.`, varredura: v, ...r });
    } catch (erro) { erroInterno(res, 'enviar', erro, 'Erro ao enviar a fila do Magento 2.'); }
};

module.exports.conferir = async function (req, res) {
    if (!await pode(req, 'enviar')) return semPermissao(res, 'enviar o estoque e o preço ao Magento 2', 'enviar');
    try {
        const empresa = await empresaLiberada(req);
        if (!empresa) return res.status(404).json({ message: NAO_LIBERADA });
        const conf = await confDaWeb(res, empresa);
        if (!conf) return;
        const r = await fila.conferir(conf);
        await auditoria.logDesktop(req, '5', `MAGENTO2: ESTOQUE E PRECO DE TODOS OS PRODUTOS POSTOS NA FILA PELO SAX WEB (EMPRESA ${empresa}): ${r.estoque} ESTOQUE(S), ${r.preco} PRECO(S)`).catch(() => {});
        res.json({ message: `${r.estoque} estoque(s) e ${r.preco} preço(s) na fila: a loja recebe nos próximos minutos.`, ...r });
    } catch (erro) { erroInterno(res, 'conferir', erro, 'Erro ao pôr o estoque e o preço na fila.'); }
};

module.exports.excluir = async function (req, res) {
    if (!await pode(req, 'excluir')) return semPermissao(res, 'excluir pendências do Magento 2', 'excluir');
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
    } catch (erro) { erroInterno(res, 'excluir', erro, 'Erro ao excluir as pendências do Magento 2.'); }
};

module.exports.PERMISSOES = PERMISSOES;
