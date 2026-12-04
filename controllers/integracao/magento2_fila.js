const helper = require('../../utils/helper.util');
const auditoria = require('../../utils/auditoria');
const filiais = require('../../utils/filiais_usuario');
const configuracao = require('../../services/integracao/magento2/configuracao');
const fila = require('../../services/integracao/magento2/fila');
const retorno = require('../../services/integracao/magento2/retorno');

/*
 * Integração Magento 2 — fila de envio à loja (estoque, preço, nota/fatura, rastreio e cancelamento, etapas 3 a 5; catálogo:
 * marca, categorias, produto, grade e fotos, etapa 6).
 * Pendências da tabela do desktop pendencias_integracao com API = 'MAGENTO2', da empresa (liberada ao usuário).
 *
 *   GET    /integracao/magento2/empresa/:id/fila                 lista (situacao, objeto, busca, offset, limit)   1014.01 / 315.01
 *   POST   /integracao/magento2/empresa/:id/fila/reenviar        { ids } envia agora, mesmo as esgotadas          433.68
 *   POST   /integracao/magento2/empresa/:id/fila/enviar          varre o retorno e envia a fila da empresa         433.68
 *   POST   /integracao/magento2/empresa/:id/fila/conferir        põe na fila estoque e preço de todos os ligados   433.68
 *   DELETE /integracao/magento2/empresa/:id/fila                 { ids } exclui (tudo ou nada)                     433.70
 *   POST   /integracao/magento2/produto/:id/enviar               põe o produto (ou a grade dele) e as fotos na fila 433.68
 *                                                                nas empresas liberadas em que está marcado para a loja
 */

const CAMINHO_1014 = 'Cadastros &gt; Colaboradores &gt; Busque o Vendedor &gt; Coluna de Ações &gt; Permissões de Acesso &gt; Aba Venda e Faturamento &gt; Supervisor &gt; 1014 - Parâmetros das integrações';
const CAMINHO_433 = 'Cadastros &gt; Colaboradores &gt; Busque o Vendedor &gt; Coluna de Ações &gt; Permissões de Acesso &gt; Aba Venda e Faturamento &gt; Configurações &gt; 433 - Integrações MaestriaTech';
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
        res.status(409).json({ message: 'A integração Magento 2 desta empresa está desligada ou é processada pelo MaestriaTech desktop: a fila é enviada por lá (Integrações MaestriaTech).' });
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
            return res.status(409).json({ message: `Nada foi enviado: ${catalogo.length} pendência(s) (${[...new Set(catalogo.map((l) => fila.NOMES_OBJETO[l.objeto] || l.objeto))].join(', ')}) ainda são enviadas pelo MaestriaTech desktop (serviço padronizado). Desmarque-as.`, ids: catalogo.map((l) => l.id) });
        }
        if (!await confDaWeb(res, empresa)) return;
        const r = await fila.processar({ empresaId: empresa, ids, manual: true, req });
        if (r.ocupado) return res.status(409).json({ message: 'A fila do Magento 2 está sendo enviada agora pela rotina automática. Tente de novo em instantes.' });
        await auditoria.logDesktop(req, '5', `PENDENCIAS MAGENTO2 REENVIADAS PELO MaestriaTech (EMPRESA ${empresa}): ${ids.join(',')} - ${r.enviadas} ENVIADA(S), ${r.erros} COM ERRO`.slice(0, 1000)).catch(() => {});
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
        await auditoria.logDesktop(req, '5', `MAGENTO2: ESTOQUE E PRECO DE TODOS OS PRODUTOS POSTOS NA FILA PELO MaestriaTech (EMPRESA ${empresa}): ${r.estoque} ESTOQUE(S), ${r.preco} PRECO(S)`).catch(() => {});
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

/**
 * "Enviar à loja Magento 2" (Produtos > Mais ações): põe na fila o produto (PRODUTO + FOTO_PRODUTO) e, se ele é variação
 * de grade marcada, a grade (GRADE + FOTO_GRADE), em cada empresa ligada, liberada ao usuário e em que o produto (ou a
 * grade) está marcado para a loja. Nas empresas processadas pelo SAX desktop a pendência fica para ele, como sempre.
 */
module.exports.enviarProduto = async function (req, res) {
    if (!await pode(req, 'enviar')) return semPermissao(res, 'enviar o produto à loja Magento 2', 'enviar');
    try {
        const id = String(req.params.id || '');
        if (!/^\d+$/.test(id)) return res.status(422).json({ message: 'Produto inválido.', erros: ['Produto inválido.'] });
        const dados = require('../../services/integracao/magento2/catalogo_dados');
        const produto = await dados.produto(Number(id));
        if (!produto) return res.status(404).json({ message: 'Produto não encontrado.' });
        const { QueryTypes } = require('sequelize');
        const B = (n) => require('../../utils/banco_empresa').banco(n);
        const empresas = await require('../../databases/sq_principal').query(`SELECT i.EMPRESA_ID AS empresa, IFNULL(i.PROCESSADO_POR, '') AS processado,
                (SELECT f.INTEGRAR_MAGENTO2 FROM ${B('publico')}.produto_magento2_filial f WHERE f.PRODUTO_ID = :produto AND f.EMPRESA_ID = i.EMPRESA_ID LIMIT 1) AS produto_marcado,
                (SELECT g.INTEGRAR_MAGENTO2 FROM ${B('publico')}.grade_magento2_filial g WHERE g.GRADE_ID = :grade AND g.EMPRESA_ID = i.EMPRESA_ID LIMIT 1) AS grade_marcada
              FROM ${B('principal')}.integracao_magento2 i WHERE i.ATIVO = 'S' ORDER BY i.EMPRESA_ID`,
        { type: QueryTypes.SELECT, replacements: { produto: produto.codigo, grade: produto.grade || 0 } });
        const liberadas = [];
        for (const e of empresas) if (await filiais.liberada(req, Number(e.empresa))) liberadas.push(e);
        if (!liberadas.length) return res.status(409).json({ message: 'Nenhuma empresa liberada para você tem a integração Magento 2 ligada (Parâmetros > Integrações > Magento 2).' });
        const enviadas = [];
        for (const e of liberadas) {
            const grade = produto.grade && e.grade_marcada === 'S';
            if (!grade && e.produto_marcado !== 'S') continue;
            if (grade) { await dados.enfileirar(e.empresa, 'GRADE', produto.grade); await dados.enfileirar(e.empresa, 'FOTO_GRADE', produto.grade); }
            if (e.produto_marcado === 'S' || grade) { await dados.enfileirar(e.empresa, 'PRODUTO', produto.codigo); await dados.enfileirar(e.empresa, 'FOTO_PRODUTO', produto.codigo); }
            enviadas.push({ empresa: Number(e.empresa), grade: !!grade, por: String(e.processado).toUpperCase() === 'WEB' ? 'WEB' : 'DESKTOP' });
        }
        if (!enviadas.length) {
            return res.status(409).json({ message: `O produto ${produto.codigo}${produto.grade ? ` (e a grade ${produto.grade})` : ''} não está marcado para a loja Magento 2 em nenhuma empresa liberada para você. A marcação fica no MaestriaTech desktop (Produtos > botão direito > Integrações > Magento 2).` });
        }
        await auditoria.logDesktop(req, '5', `MAGENTO2: PRODUTO ${produto.codigo} POSTO NA FILA PELO MaestriaTech (EMPRESA(S) ${enviadas.map((e) => e.empresa).join(',')})`).catch(() => {});
        const desktop = enviadas.filter((e) => e.por === 'DESKTOP').map((e) => e.empresa);
        res.json({
            message: `Produto ${produto.codigo}${enviadas.some((e) => e.grade) ? ` (com a grade ${produto.grade})` : ''} na fila da loja Magento 2 da(s) empresa(s) ${enviadas.map((e) => e.empresa).join(', ')}: vai à loja nos próximos minutos${desktop.length ? ` (empresa(s) ${desktop.join(', ')}: pelo MaestriaTech desktop)` : ''}.`,
            empresas: enviadas,
        });
    } catch (erro) { erroInterno(res, 'enviarProduto', erro, 'Erro ao pôr o produto na fila do Magento 2.'); }
};

module.exports.PERMISSOES = PERMISSOES;
