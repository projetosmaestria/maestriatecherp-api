const db_principal = require('../../databases/sq_principal');
const helper = require('../../utils/helper.util');
const auditoria = require('../../utils/auditoria');
const bancoEmpresa = require('../../utils/banco_empresa');
const volumes = require('../../services/logistica/datafrete/volumes');
const cotacao = require('../../services/logistica/datafrete/cotacao');
const pedidoVersao = require('../../services/vendas/pedido_versao');
const { LOG, consultar, executar, entidade, registroParaAcao, podeVer, apelidoUsuario, SITUACOES } = require('./pedido_venda').interno;

/*
 * Cotação de frete por volumes do orçamento/pedido ("Cotação DataFrete" do menu da consulta de orçamentos/pedidos e
 * botão do pedido gravado no SAX desktop, uFrmCotacaoVolumes.pas), com as permissões do desktop (433 - Integrações SAX):
 *
 *   GET  /pedidos_venda/:id/cotacao_frete         433.111  volumes, cotação gravada, unidade e o que o usuário pode fazer
 *   POST /pedidos_venda/:id/cotacao_frete/cotar   433.114  cota na Datafrete com os volumes (não grava nada)
 *   PUT  /pedidos_venda/:id/cotacao_frete         433.113 (volumes) / 433.114 (cotação por integração ou manual)
 *
 * Ao gravar uma cotação com valor, como o desktop: status "frete cotado" da empresa (STATUS_PEDIDO_FRETE_COTADO_ID) com o
 * histórico, histórico do valor e aviso no sino a quem tem "Avisar cotação para faturamento" no colaborador. No SAX Web,
 * a cotação também vai para o pedido (transportadora, previsão de entrega, valor do frete da API e código da cotação
 * Datafrete, que a nota herda e envia à Datafrete); o valor do frete do pedido muda só pelo formulário, que recalcula
 * as parcelas. Registro faturado, baixado, cancelado ou reprovado: só consulta.
 */

const P = () => bancoEmpresa.prefixo();
const CAMINHO_433 = 'Cadastros &gt; Colaboradores &gt; Busque o Vendedor &gt; Coluna de Ações &gt; Permissões de Acesso &gt; Aba Venda e Faturamento &gt; Configurações &gt; 433 - Integrações MaestriaTech';
const PERMISSOES = {
    abrir: { codigo: '433.111', nome: 'Cotação de Volumes DataFrete', acao: 'abrir a cotação de frete por volumes' },
    volumes: { codigo: '433.113', nome: 'Permitir informar volumes na cotação de frete', acao: 'informar os volumes na cotação de frete' },
    cotar: { codigo: '433.114', nome: 'Permitir cotar frete manual/por integração na cotação de volumes', acao: 'cotar o frete (pela Datafrete ou manual) na cotação de volumes' },
};
const ROTULOS = {
    volumes: 'Volumes da cotação de frete', cotacao_frete: 'Cotação de frete', transportadora: 'Transportadora', previsao_entrega: 'Previsão de entrega',
    valor_frete_api: 'Valor do frete (Datafrete)', cotacao_datafrete_id: 'Cotação Datafrete',
};

const texto = (v) => String(v ?? '').trim();
const arred2 = (v) => Math.round((Number(v) || 0) * 100) / 100;
const pode = (p, req) => helper.verificarPermissao(p.codigo, req.userId);
const mensagemPermissao = (p) => `Você não tem permissão para ${p.acao}.<br><br><b>Solicite a um supervisor a liberação no caminho:</b><br><small>${CAMINHO_433} &gt; Marcar ${p.nome} (${p.codigo})</small>`;
const semPermissao = (res, p) => res.status(403).json({ message: mensagemPermissao(p), permissao: p.codigo });
const moedaBr = (v) => arred2(v).toLocaleString('pt-BR', { minimumFractionDigits: 2, maximumFractionDigits: 2 });

function nomeDo(r) {
    const e = entidade(r).replace(' de venda', '');
    return `${e} ${r.codigo}`;
}

/** Só consulta: registro encerrado ou já faturado (a cotação não muda mais). Devolve o motivo ou ''. */
function motivoSomenteLeitura(r) {
    if (['FI', 'BM', 'CA', 'RE'].includes(r.situacao)) return `${nomeDo(r)} está ${String(SITUACOES[r.situacao] || r.situacao).toLowerCase()}: a cotação de frete fica só para consulta.`;
    if (Number(r.faturado) > 0) return `${nomeDo(r)} já foi faturado (total ou parcialmente): a cotação de frete fica só para consulta.`;
    return '';
}

/** Registro da rota visível ao usuário, com a 433.111; senão responde (404/403) e devolve null. */
async function registro(req, res, transaction) {
    if (!(await pode(PERMISSOES.abrir, req))) { semPermissao(res, PERMISSOES.abrir); return null; }
    const codigo = Number(helper.verificarDecodificarPk(req.params.id)) || 0;
    const r = codigo ? await registroParaAcao(codigo, transaction) : null;
    if (!r || !(await podeVer(req, r))) { res.status(404).json({ message: 'Registro de venda não encontrado.' }); return null; }
    return r;
}

async function dadosDoPedido(codigo) {
    const [c] = await consultar(`
        SELECT c.TOTAL_PRODUTOS total_produtos, c.VALOR_FRETE valor_frete, c.VALOR_FRETE_API valor_frete_api, TRIM(c.COTACAO_DATAFRETE_ID) cotacao_datafrete_id,
               c.TRANSPORTADORA transportadora, TRIM(COALESCE(NULLIF(TRIM(f.NOME_FANTASIA), ''), f.RAZAO_SOCIAL)) transportadora_nome,
               IF(c.PREVISAO_ENTREGA > '1900-01-01', DATE_FORMAT(c.PREVISAO_ENTREGA, '%Y-%m-%d'), NULL) previsao_entrega,
               TRIM(COALESCE(NULLIF(TRIM(cl.APELIDO), ''), cl.NOME)) cliente_nome
          FROM ${P()}_principal.cad_orca c
          LEFT JOIN ${P()}_publico.cad_forn f ON f.CODIGO = c.TRANSPORTADORA
          LEFT JOIN ${P()}_publico.cad_clie cl ON cl.CODIGO = c.CLIENTE
         WHERE c.CODIGO = :codigo`, { codigo });
    return c || {};
}

const mesmosVolumes = (a, b) => a.length === b.length && a.every((v, i) => ['peso', 'largura', 'altura', 'comprimento'].every((c) => arred2(v[c]) === arred2(b[i][c])));

/** GET /pedidos_venda/:id/cotacao_frete */
module.exports.obter = async function (req, res) {
    try {
        const r = await registro(req, res);
        if (!r) return;
        const [dados, pedido, un, podeVolumes, podeCotar, versao] = await Promise.all([
            volumes.ler(r.codigo), dadosDoPedido(r.codigo), volumes.unidade(r.filial),
            pode(PERMISSOES.volumes, req), pode(PERMISSOES.cotar, req), pedidoVersao.calcular(r.codigo),
        ]);
        const leitura = motivoSomenteLeitura(r);
        res.json({
            codigo: r.codigo, nome: nomeDo(r), situacao: r.situacao, situacao_nome: SITUACOES[r.situacao] || r.situacao,
            somente_leitura: !!leitura, motivo_leitura: leitura || null,
            cliente: { codigo: Number(r.cliente) || 0, nome: texto(pedido.cliente_nome) }, empresa: Number(r.filial) || 0,
            total_produtos: arred2(pedido.total_produtos), valor_frete: arred2(pedido.valor_frete),
            pedido: {
                transportadora: Number(pedido.transportadora) > 0 ? { codigo: Number(pedido.transportadora), nome: texto(pedido.transportadora_nome) } : null,
                previsao_entrega: pedido.previsao_entrega || null, valor_frete_api: arred2(pedido.valor_frete_api), cotacao_datafrete_id: texto(pedido.cotacao_datafrete_id),
            },
            ativa: un.ativa, unidade: un.unidade, max_volumes: volumes.MAX_VOLUMES,
            volumes: dados.volumes, cotacao: dados.cotacao,
            permissoes: { volumes: podeVolumes, cotar: podeCotar },
            avisos: { volumes: podeVolumes ? null : mensagemPermissao(PERMISSOES.volumes), cotar: podeCotar ? null : mensagemPermissao(PERMISSOES.cotar) },
            versao: versao ? versao.versao : null,
        });
    } catch (erro) {
        console.error('Erro em cotacao_frete.obter:', erro);
        if (!res.headersSent) res.status(500).json({ message: 'Erro ao consultar a cotação de frete.' });
    }
};

/** POST /pedidos_venda/:id/cotacao_frete/cotar { volumes?, empresa_escolhida? } — opções da Datafrete para os volumes. */
module.exports.cotar = async function (req, res) {
    try {
        const r = await registro(req, res);
        if (!r) return;
        if (!(await pode(PERMISSOES.cotar, req))) return semPermissao(res, PERMISSOES.cotar);
        const leitura = motivoSomenteLeitura(r);
        if (leitura) return res.status(409).json({ message: leitura });
        const b = req.body || {};
        let lista;
        if (Array.isArray(b.volumes)) {
            const v = volumes.validarVolumes(b.volumes);
            if (v.problemas.length) return res.status(422).json({ message: `Confira os volumes: ${v.problemas.join('; ')}.`, campos: v.problemas });
            lista = v.volumes;
        } else {
            lista = (await volumes.ler(r.codigo)).volumes;
        }
        if (!lista.length) return res.status(422).json({ message: 'Informe ao menos um volume (peso e medidas) para cotar o frete.', campos: ['Informe ao menos um volume'] });
        const pedido = await dadosDoPedido(r.codigo);
        const resultado = await cotacao.cotar({
            empresa: Number(r.filial) || 0, empresaEscolhida: Number(b.empresa_escolhida) || 0, cliente: Number(r.cliente) || 0,
            volumes: lista, valorVolumes: arred2(pedido.total_produtos),
        });
        res.json(resultado);
    } catch (erro) {
        if (erro instanceof cotacao.ErroCotacao) {
            return res.status(erro.status).json({ message: erro.message, codigo: erro.codigo, campos: erro.campos, empresas: erro.empresas });
        }
        console.error('Erro em cotacao_frete.cotar:', erro);
        if (!res.headersSent) res.status(500).json({ message: 'Erro ao cotar o frete na Datafrete.' });
    }
};

const textoVolumes = (lista) => (lista.length
    ? `${lista.length} volume(s): ${lista.map((v, i) => `${i + 1}) ${moedaBr(v.peso)} kg, ${moedaBr(v.comprimento)} × ${moedaBr(v.largura)} × ${moedaBr(v.altura)}`).join('; ')}`
    : 'nenhum volume');
const textoCotacao = (c) => {
    if (!c || !(c.valor > 0)) return '';
    const transp = c.transportadora ? `${c.transportadora.codigo} - ${c.transportadora.nome}` : (c.opcao && c.opcao.transportador) || 'sem transportadora';
    return `${c.tipo === 'MANUAL' ? `Manual${c.numero ? ` nº ${c.numero}` : ''}` : 'Datafrete'}: R$ ${moedaBr(c.valor)}, ${transp}${c.previsao ? `, previsão ${c.previsao.split('-').reverse().join('/')}` : ''}`;
};

/** PUT /pedidos_venda/:id/cotacao_frete { volumes?, cotacao?, versao? } */
module.exports.gravar = async function (req, res) {
    try {
        const b = req.body || {};
        const temVolumes = Array.isArray(b.volumes);
        const temCotacao = b.cotacao && typeof b.cotacao === 'object';
        if (!temVolumes && !temCotacao) return res.status(422).json({ message: 'Nada a gravar: informe os volumes e/ou a cotação.' });
        const [podeVolumes, podeCotar] = await Promise.all([pode(PERMISSOES.volumes, req), pode(PERMISSOES.cotar, req)]);
        if (temCotacao && !podeCotar) {
            if (!(await pode(PERMISSOES.abrir, req))) return semPermissao(res, PERMISSOES.abrir);
            return semPermissao(res, PERMISSOES.cotar);
        }
        let validos = null;
        if (temVolumes) {
            const v = volumes.validarVolumes(b.volumes);
            if (v.problemas.length) return res.status(422).json({ message: `Confira os volumes: ${v.problemas.join('; ')}.`, campos: v.problemas });
            validos = v.volumes;
        }
        const quem = await apelidoUsuario(Number(req.userId) || 0);

        let antes = null;
        const resultado = await db_principal.transaction(async (t) => {
            const r = await registro(req, res, t);
            if (!r) return { enviado: true };
            const leitura = motivoSomenteLeitura(r);
            if (leitura) return { status: 409, corpo: { message: leitura } };
            const conflito = await pedidoVersao.conferir(r.codigo, b.versao, { nome: nomeDo(r), transaction: t });
            if (conflito) return { status: 409, corpo: conflito };
            const atual = await volumes.ler(r.codigo, t);
            const volumesMudaram = !!validos && !mesmosVolumes(validos, atual.volumes);
            if (volumesMudaram && !podeVolumes) return { status: 403, corpo: { message: mensagemPermissao(PERMISSOES.volumes), permissao: PERMISSOES.volumes.codigo } };
            let campos = null;
            let idCotacao;
            if (temCotacao) {
                const c = await volumes.camposDaCotacao(b.cotacao, t);
                if (c.problemas) return { status: 422, corpo: { message: `Confira a cotação: ${c.problemas.join('; ')}.`, campos: c.problemas } };
                campos = c.campos;
                idCotacao = c.idCotacao;
            }
            if (!volumesMudaram && !campos) return { status: 200, igual: true };
            antes = { r, atual, pedido: await dadosDoPedido(r.codigo) };
            await volumes.gravar(t, r.codigo, { volumes: volumesMudaram ? validos : null, campos, idCotacao });
            let efeitos = { status: null, avisar: false };
            if (campos) {
                // Pedido: transportadora, previsão, valor do frete da API e código da cotação (o valor do frete muda só no formulário)
                const sets = ['VALOR_FRETE_API = :valor', 'COTACAO_DATAFRETE_ID = :cot'];
                const repl = { valor: campos.VALOR, cot: idCotacao || null, codigo: r.codigo };
                if (campos.TRANSPORTADORA_ID > 0) { sets.push('TRANSPORTADORA = :transp'); repl.transp = campos.TRANSPORTADORA_ID; }
                if (campos.DATA_PREVISAO_ENTREGA) { sets.push('PREVISAO_ENTREGA = :prev'); repl.prev = campos.DATA_PREVISAO_ENTREGA; }
                await executar(`UPDATE ${P()}_principal.cad_orca SET ${sets.join(', ')} WHERE CODIGO = :codigo`, repl, t);
                efeitos = await volumes.efeitosDaCotacao(t, req, { ...r, status: r.status }, {
                    valorAnterior: atual.cotacao ? atual.cotacao.valor : 0, valor: campos.VALOR, apelido: quem.apelido,
                });
            }
            return { status: 200, r, volumesMudaram, cotacaoGravada: !!campos, efeitos };
        });
        if (resultado.enviado) return;
        if (resultado.status !== 200) return res.status(resultado.status).json(resultado.corpo);
        if (resultado.igual) return res.json({ message: 'Nada mudou na cotação de frete.', igual: true });

        const { r, efeitos } = resultado;
        const depois = await volumes.ler(r.codigo);
        const pedido = await dadosDoPedido(r.codigo);
        await auditoria.registrar(req, {
            ...LOG, rotulos: { ...LOG.rotulos, ...ROTULOS }, entidade: entidade(r), registroId: r.codigo, acao: 'A',
            antes: {
                volumes: textoVolumes(antes.atual.volumes), cotacao_frete: textoCotacao(antes.atual.cotacao),
                transportadora: antes.pedido.transportadora > 0 ? `${antes.pedido.transportadora} - ${texto(antes.pedido.transportadora_nome)}` : '',
                previsao_entrega: antes.pedido.previsao_entrega || '', valor_frete_api: moedaBr(antes.pedido.valor_frete_api), cotacao_datafrete_id: texto(antes.pedido.cotacao_datafrete_id),
            },
            depois: {
                volumes: textoVolumes(depois.volumes), cotacao_frete: textoCotacao(depois.cotacao),
                transportadora: pedido.transportadora > 0 ? `${pedido.transportadora} - ${texto(pedido.transportadora_nome)}` : '',
                previsao_entrega: pedido.previsao_entrega || '', valor_frete_api: moedaBr(pedido.valor_frete_api), cotacao_datafrete_id: texto(pedido.cotacao_datafrete_id),
            },
            descricao: `nº ${r.codigo} - cotação de frete por volumes`,
        });
        if (resultado.volumesMudaram) {
            await auditoria.logDesktop(req, '5', `COTAÇÃO DE FRETE DO PEDIDO ${r.codigo}: ${depois.volumes.length} VOLUME(S) INFORMADO(S) (MaestriaTech)`).catch(() => {});
        }
        let avisados = 0;
        if (resultado.cotacaoGravada && efeitos.avisar) avisados = await volumes.avisarLiberado(r, depois.cotacao ? depois.cotacao.valor : 0);
        else if (resultado.volumesMudaram) await volumes.avisarAguardando(r.codigo);
        const versao = await pedidoVersao.calcular(r.codigo);
        const partes = [];
        if (resultado.volumesMudaram) partes.push(`${depois.volumes.length} volume(s) gravado(s)`);
        if (resultado.cotacaoGravada) partes.push(`cotação de R$ ${moedaBr(depois.cotacao ? depois.cotacao.valor : 0)} gravada`);
        if (efeitos.status) partes.push(`status alterado para "${efeitos.status.descricao}"`);
        res.json({
            message: `${nomeDo(r)}: ${partes.join(', ')}.`,
            volumes: depois.volumes, cotacao: depois.cotacao, status: efeitos.status, avisados,
            pedido: {
                transportadora: pedido.transportadora > 0 ? { codigo: Number(pedido.transportadora), nome: texto(pedido.transportadora_nome) } : null,
                previsao_entrega: pedido.previsao_entrega || null, valor_frete_api: arred2(pedido.valor_frete_api), cotacao_datafrete_id: texto(pedido.cotacao_datafrete_id),
            },
            versao: versao ? versao.versao : null,
        });
    } catch (erro) {
        console.error('Erro em cotacao_frete.gravar:', erro);
        if (!res.headersSent) res.status(500).json({ message: 'Erro ao gravar a cotação de frete. Nada foi gravado.' });
    }
};

module.exports.interno = { motivoSomenteLeitura, mesmosVolumes, textoVolumes, textoCotacao, PERMISSOES };
