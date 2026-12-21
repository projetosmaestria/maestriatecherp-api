const helper = require('../../utils/helper.util');
const auditoria = require('../../utils/auditoria');
const filiais = require('../../utils/filiais_usuario');
const configuracao = require('../../services/integracao/mercos/configuracao');
const fila = require('../../services/integracao/mercos/fila');
const retorno = require('../../services/integracao/mercos/retorno');

/*
 * Integração Mercos — fila de envio à Mercos (estoque, preço, situação do pedido, nota fiscal e títulos vencidos; etapa
 * 3). Pendências da tabela do desktop pendencias_integracao com API = 'MERCOS', da empresa (liberada ao usuário).
 *
 *   GET    /mercos/empresa/:id/fila             lista (situacao, objeto, busca, offset, limit)          1014.01 / 315.01 / 433.11
 *   POST   /mercos/empresa/:id/fila/reenviar    { ids } envia agora, mesmo as esgotadas                 433.11
 *   POST   /mercos/empresa/:id/fila/enviar      varre as notas e envia a fila da empresa                433.11
 *   POST   /mercos/empresa/:id/fila/titulos     põe na fila os títulos vencidos (e os pagos já enviados) 433.15
 *   DELETE /mercos/empresa/:id/fila             { ids } exclui (tudo ou nada)                           433.14
 *   POST   /mercos/empresa/:id/carga/:tipo      carga inicial (clientes, produtos, estoques, precos,    433.11
 *                                               auxiliares): põe na fila; a rotina envia aos poucos (etapa 4)
 *   POST   /mercos/empresa/:id/carga/codigos    busca na Mercos os códigos dos produtos pelo SKU, em     433.11
 *                                               segundo plano; o sino avisa ao terminar
 */

const CAMINHO_1014 = 'Cadastros &gt; Colaboradores &gt; Busque o Vendedor &gt; Coluna de Ações &gt; Permissões de Acesso &gt; Aba Venda e Faturamento &gt; Supervisor &gt; 1014 - Parâmetros das integrações';
const CAMINHO_433 = 'Cadastros &gt; Colaboradores &gt; Busque o Vendedor &gt; Coluna de Ações &gt; Permissões de Acesso &gt; Aba Venda e Faturamento &gt; Configurações &gt; 433 - Integrações MaestriaTech';
const PERMISSOES = {
    consultar: { codigos: ['1014.01', '315.01', '433.11'], caminho: `${CAMINHO_1014} &gt; Marcar Consultar (1014.01)` },
    enviar: { codigos: ['433.11'], caminho: `${CAMINHO_433} &gt; Marcar Sincronizar Dados Mercos (433.11)` },
    excluir: { codigos: ['433.14'], caminho: `${CAMINHO_433} &gt; Marcar Excluir Pendências Mercos (433.14)` },
    titulos: { codigos: ['433.15'], caminho: `${CAMINHO_433} &gt; Marcar Sincronizar Títulos Vencidos Mercos (433.15)` },
};
const NAO_LIBERADA = 'Empresa não encontrada ou não liberada para você (Cadastros > Colaboradores > Liberação de filial).';
const OCUPADA = 'A fila da Mercos está sendo enviada agora pela rotina automática. Tente de novo em instantes.';
const LOG = {
    tabela: 'pendencias_integracao', entidade: 'Mercos: pendência de envio',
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
    console.error(`Erro em mercos_fila.${onde}:`, erro && erro.message);
    res.status(500).json({ message: mensagem });
}

/** A empresa processa pela web? Senão 409 (a fila é do desktop). */
async function confDaWeb(res, empresa) {
    const conf = await configuracao.configuracao(empresa);
    if (!conf || !conf.ativo || conf.processadoPor !== 'WEB') {
        res.status(409).json({ message: 'A integração Mercos desta empresa está desligada ou é processada pelo MaestriaTech desktop: a fila é enviada por lá (Integrações MaestriaTech).' });
        return null;
    }
    if (!configuracao.acessoCompleto(conf)) {
        res.status(409).json({ message: 'Informe o endereço da API e os tokens da Mercos desta empresa antes de enviar a fila.' });
        return null;
    }
    return conf;
}

module.exports.listar = async function (req, res) {
    try {
        if (!await pode(req, 'consultar')) return semPermissao(res, 'consultar a fila da Mercos', 'consultar');
        const empresa = await empresaLiberada(req);
        if (!empresa) return res.status(404).json({ message: NAO_LIBERADA });
        res.json(await fila.listar(empresa, req.query || {}));
    } catch (erro) { erroInterno(res, 'listar', erro, 'Erro ao consultar a fila da Mercos.'); }
};

module.exports.reenviar = async function (req, res) {
    if (!await pode(req, 'enviar')) return semPermissao(res, 'enviar as pendências da Mercos', 'enviar');
    try {
        const empresa = await empresaLiberada(req);
        if (!empresa) return res.status(404).json({ message: NAO_LIBERADA });
        const ids = lerIds(req.body);
        if (!ids.length) return res.status(422).json({ message: 'Escolha as pendências a enviar.', erros: ['Escolha as pendências a enviar.'] });
        const linhas = await fila.linhasDaEmpresa(empresa, ids);
        if (linhas.length !== ids.length) return res.status(404).json({ message: 'Alguma pendência não existe mais (já foi enviada ou excluída). Atualize a lista: nada foi enviado.' });
        const fora = linhas.filter((l) => !fila.OBJETOS_WEB.includes(l.objeto));
        if (fora.length) {
            return res.status(409).json({
                message: `Nada foi enviado: ${fora.length} pendência(s) (${[...new Set(fora.map((l) => fila.NOMES_OBJETO[l.objeto] || l.objeto))].join(', ')}) o MaestriaTech desktop ainda envia (Integrações MaestriaTech). Desmarque-as.`,
                ids: fora.map((l) => l.id),
            });
        }
        if (!await confDaWeb(res, empresa)) return;
        const r = await fila.processar({ empresaId: empresa, ids, manual: true, req });
        if (r.ocupado) return res.status(409).json({ message: OCUPADA });
        await auditoria.logDesktop(req, '5', `PENDENCIAS MERCOS REENVIADAS PELO MaestriaTech (EMPRESA ${empresa}): ${ids.join(',')} - ${r.enviadas} ENVIADA(S), ${r.erros} COM ERRO`.slice(0, 1000)).catch(() => {});
        res.json({ message: `${r.enviadas} de ${r.processadas} pendência(s) enviada(s).`, ...r });
    } catch (erro) { erroInterno(res, 'reenviar', erro, 'Erro ao enviar as pendências da Mercos.'); }
};

module.exports.enviar = async function (req, res) {
    if (!await pode(req, 'enviar')) return semPermissao(res, 'enviar a fila da Mercos', 'enviar');
    try {
        const empresa = await empresaLiberada(req);
        if (!empresa) return res.status(404).json({ message: NAO_LIBERADA });
        const conf = await confDaWeb(res, empresa);
        if (!conf) return;
        const v = await retorno.varrerNotas(conf);
        const r = await fila.processar({ empresaId: empresa, req });
        if (r.ocupado) return res.status(409).json({ message: OCUPADA });
        res.json({ message: `${r.enviadas} enviada(s), ${r.erros} com erro${r.processadas ? '' : ' (nada a enviar agora)'}.`, varredura: v, ...r });
    } catch (erro) { erroInterno(res, 'enviar', erro, 'Erro ao enviar a fila da Mercos.'); }
};

module.exports.titulos = async function (req, res) {
    if (!await pode(req, 'titulos')) return semPermissao(res, 'enviar os títulos vencidos à Mercos', 'titulos');
    try {
        const empresa = await empresaLiberada(req);
        if (!empresa) return res.status(404).json({ message: NAO_LIBERADA });
        const conf = await confDaWeb(res, empresa);
        if (!conf) return;
        const v = await retorno.varrerTitulos(conf);
        if (v.desligado) return res.status(409).json({ message: '"Enviar os títulos vencidos do contas a receber" está desmarcado nos parâmetros desta empresa: marque e grave antes de enviar.' });
        const r = await fila.processar({ empresaId: empresa, req });
        await auditoria.logDesktop(req, '5', `MERCOS: TITULOS VENCIDOS POSTOS NA FILA PELO MaestriaTech (EMPRESA ${empresa}): ${v.vencidos} VENCIDO(S), ${v.pagos} PAGO(S)`).catch(() => {});
        const envio = r.ocupado ? ' A rotina automática está enviando a fila agora: os títulos vão nos próximos minutos.' : ` ${r.enviadas} enviada(s), ${r.erros} com erro.`;
        res.json({ message: `${v.vencidos} título(s) vencido(s) e ${v.pagos} pago(s) na fila.${envio}`, ...v, envio: r });
    } catch (erro) { erroInterno(res, 'titulos', erro, 'Erro ao enviar os títulos vencidos à Mercos.'); }
};

module.exports.excluir = async function (req, res) {
    if (!await pode(req, 'excluir')) return semPermissao(res, 'excluir pendências da Mercos', 'excluir');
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
    } catch (erro) { erroInterno(res, 'excluir', erro, 'Erro ao excluir as pendências da Mercos.'); }
};

const enfileirar = () => require('../../services/integracao/mercos/enfileirar');

module.exports.carga = async function (req, res) {
    if (!await pode(req, 'enviar')) return semPermissao(res, 'fazer a carga inicial da Mercos', 'enviar');
    try {
        const empresa = await empresaLiberada(req);
        if (!empresa) return res.status(404).json({ message: NAO_LIBERADA });
        const tipo = String(req.params.tipo || '');
        if (!enfileirar().CARGAS[tipo]) return res.status(422).json({ message: 'Carga desconhecida.', erros: ['Carga desconhecida.'] });
        if (!await confDaWeb(res, empresa)) return;
        const r = await enfileirar().carga(empresa, tipo);
        await auditoria.logDesktop(req, '5', `MERCOS: CARGA INICIAL DE ${r.rotulo.toUpperCase()} POSTA NA FILA PELO MaestriaTech (EMPRESA ${empresa}): ${JSON.stringify(r.objetos)}`.slice(0, 1000)).catch(() => {});
        const detalhes = Object.entries(r.objetos).filter(([, n]) => n > 0).map(([o, n]) => `${fila.NOMES_OBJETO[o] || o}: ${n}`);
        res.json({
            message: r.total
                ? `${r.rotulo}: ${r.total} envio(s) na fila (${detalhes.join(', ')}). A rotina automática envia aos poucos; acompanhe na fila de envio.`
                : `${r.rotulo}: nada a enviar com os parâmetros atuais (confira "Somente itens com Site" e os cadastros marcados para a Mercos).`,
            ...r,
        });
    } catch (erro) { erroInterno(res, 'carga', erro, 'Erro ao fazer a carga inicial da Mercos.'); }
};

module.exports.codigos = async function (req, res) {
    if (!await pode(req, 'enviar')) return semPermissao(res, 'buscar os códigos dos produtos na Mercos', 'enviar');
    try {
        const empresa = await empresaLiberada(req);
        if (!empresa) return res.status(404).json({ message: NAO_LIBERADA });
        const conf = await confDaWeb(res, empresa);
        if (!conf) return;
        const usuario = Number(req.userId) || 0;
        // Leitura de todo o catálogo da Mercos: em segundo plano, com o aviso no sino ao terminar
        setImmediate(async () => {
            const notificacao = require('../../utils/notificacao');
            const link = `param/integracoes/mercos/${empresa}`;
            try {
                const r = await require('../../services/integracao/mercos/cadastros_produto').buscarCodigosPorSku(conf, require('../../services/integracao/mercos/cliente').criarCliente());
                await auditoria.logDesktop(req, '5', `MERCOS: CODIGOS DOS PRODUTOS BUSCADOS PELO SKU NO MaestriaTech (EMPRESA ${empresa}): ${JSON.stringify(r)}`.slice(0, 1000)).catch(() => {});
                await notificacao.criar(usuario, {
                    tipo: 'MERCOS_FILA', titulo: `Mercos: códigos dos produtos buscados (empresa ${empresa})`, link,
                    mensagem: `${Number(r.lidos) || 0} produto(s) lidos na Mercos, ${Number(r.vinculados) || 0} vinculado(s) a produtos do MaestriaTech pelo SKU${Number(r.sem_produto) ? ` e ${r.sem_produto} sem produto correspondente no MaestriaTech` : ''}.`,
                });
            } catch (erro) {
                console.error(`[mercos] busca dos códigos pelo SKU (empresa ${empresa}):`, erro && erro.message);
                await notificacao.criar(usuario, { tipo: 'MERCOS_FILA', titulo: `Mercos: falha ao buscar os códigos dos produtos (empresa ${empresa})`, link, mensagem: String(erro && erro.message || erro) }).catch(() => {});
            }
        });
        res.status(202).json({ message: 'Busca dos códigos dos produtos na Mercos iniciada. O sino avisa quando terminar.' });
    } catch (erro) { erroInterno(res, 'codigos', erro, 'Erro ao buscar os códigos dos produtos na Mercos.'); }
};

module.exports.PERMISSOES = PERMISSOES;
