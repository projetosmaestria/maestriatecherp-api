const { QueryTypes } = require('sequelize');
const db_principal = require('../../../databases/sq_principal');
const bancoEmpresa = require('../../../utils/banco_empresa');
const auditoria = require('../../../utils/auditoria');
const b = require('../baixa/banco');
const http = require('./cliente_http');
const c = require('./conversao');

/*
 * ProJuris: fila das baixas e estornos de títulos a receber (pendencias_integracao, API = 'PROJURIS').
 *
 * Mesmo formato do SAX desktop (InserePendenciaIntegracaoProJuris, uFuncoesIntegracoes.pas): OBJETO = 'CONTA_RECEBER',
 * ID_OBJETO = VALOR = código do título, EMPRESA_ID = empresa do título, tabela_preco_id = 0 (a chave única da tabela
 * junta baixa e estorno do mesmo título numa linha só). Assim o desktop também enxerga e processa a fila.
 *
 * marcar(t, ...)   chamado pelo serviço único de baixa DENTRO da transação da baixa/estorno: o título com vínculo no
 *                  ProJuris (ct_receb_projuris) de empresa com a integração ligada ganha (ou renova) a pendência.
 *                  Nada é enviado durante a baixa: a tela não espera o ProJuris.
 * processar(...)   envia a fila (rotina a cada minuto com PROJURIS_AGENDADO=S, ou "Reprocessar" na tela de pendências).
 *
 * O envio olha o ESTADO ATUAL do título, como o desktop (integrarContaReceber): pago e ainda não baixado no ProJuris →
 * baixa (/pagamento/baixa-unitaria, com desconto, juros e multa separados); em aberto e baixado no ProJuris → estorno
 * (/pagamento/estorno, com a data real do estorno, guardada na pendência). Baixa e estorno antes do envio se anulam.
 * Resposta 412 "pagamento já baixado" (ou qualquer recusa em que o ProJuris já está no estado desejado) conta como
 * sincronizado. Baixa parcial: o ProJuris cria uma parcela nova com o restante, que é ligada ao título do restante
 * criado pelo SAX (não é importada de novo).
 */

const API = 'PROJURIS';
const OBJETO = 'CONTA_RECEBER';
const MAX_TENTATIVAS_AUTOMATICAS = 5;
const POR_RODADA = 200;
const TOL = 0.009;

const P = () => bancoEmpresa.prefixo();
const PRI = () => b.PRI();
const FIN = () => b.FIN();
const texto = (v) => String(v ?? '').trim();
const agoraIso = () => { const a = b.agora(); return `${a.data} ${a.hora}`; };

// ------------------------------------------------------------------------------------------- marcar (na baixa)

const cacheLigadas = new Map(); // banco principal → { ate, empresas }
/** Empresas com a integração ligada (60 s em memória; base sem a tabela do ProJuris = nenhuma). */
async function empresasLigadas() {
    const chave = PRI();
    const agora = Date.now();
    const atual = cacheLigadas.get(chave);
    if (atual && atual.ate > agora) return atual.empresas;
    let empresas = new Set();
    try {
        const linhas = await b.consultar(`SELECT EMPRESA_ID AS empresa FROM ${PRI()}.integracao_projuris WHERE INTEGRACAO_ATIVA = 'S'`);
        empresas = new Set(linhas.map((l) => Number(l.empresa)));
    } catch (e) {
        empresas = new Set();
    }
    cacheLigadas.set(chave, { ate: agora + 60000, empresas });
    return empresas;
}
const limparCache = () => cacheLigadas.clear();

/**
 * Gera (ou renova) a pendência PROJURIS dos títulos com vínculo, na transação `t` da baixa/estorno.
 * opcoes: { codigos, grupo (originadores: AGRUP_DESTINO), evento: 'baixa' | 'estorno', residual (título do restante
 * da baixa parcial) }. Devolve os códigos marcados.
 */
async function marcar(t, { codigos = [], grupo = 0, evento = 'baixa', residual = 0 } = {}) {
    const ligadas = await empresasLigadas();
    if (!ligadas.size) return [];
    const lista = [...new Set((codigos || []).map(Number).filter((n) => n > 0))];
    if (!lista.length && !(Number(grupo) > 0)) return [];
    const onde = [];
    if (lista.length) onde.push('cr.CODIGO IN (:lista)');
    if (Number(grupo) > 0) onde.push('cr.AGRUP_DESTINO = :grupo');
    const linhas = await b.consultar(`SELECT cr.CODIGO AS codigo, cr.FILIAL AS filial FROM ${FIN()}.ct_receb cr
		JOIN ${FIN()}.ct_receb_projuris p ON p.CONTA_RECEBER_ID = cr.CODIGO WHERE ${onde.join(' OR ')}`, { lista, grupo: Number(grupo) || 0 }, t);
    const marcados = [];
    for (const l of linhas) {
        if (!ligadas.has(Number(l.filial))) continue;
        const valor = String(l.codigo);
        const [atual] = await b.consultar(`SELECT ID AS id, CONTEUDO_JSON AS conteudo FROM ${PRI()}.pendencias_integracao
			WHERE API = 'PROJURIS' AND OBJETO = 'CONTA_RECEBER' AND ID_OBJETO = :codigo AND EMPRESA_ID = :filial AND VALOR = :valor
			ORDER BY ID LIMIT 1 FOR UPDATE`, { codigo: Number(l.codigo), filial: Number(l.filial), valor }, t);
        const anterior = (atual && c.lerJson(atual.conteudo)) || {};
        const conteudo = {
            ...anterior, origem: 'SAXWEB', tentativas: 0,
            eventos: [...(Array.isArray(anterior.eventos) ? anterior.eventos : []), { evento, em: agoraIso() }].slice(-10),
        };
        if (evento === 'estorno') conteudo.data_estorno = b.agora().data;
        if (Number(residual) > 0 && Number(l.codigo) === lista[0]) conteudo.residual = Number(residual);
        const json = JSON.stringify(conteudo);
        if (atual) {
            await b.executar(`UPDATE ${PRI()}.pendencias_integracao SET DATA_CADASTRO = NOW(), RESULTADO = NULL, CONTEUDO_JSON = :json,
				DATA_INTEGRACAO = '0000-00-00 00:00:00' WHERE ID = :id`, { json, id: atual.id }, t);
        } else {
            await b.inserir(`INSERT INTO ${PRI()}.pendencias_integracao (OBJETO, ID_OBJETO, DATA_CADASTRO, API, PRIORIDADE, EMPRESA_ID, VALOR, tabela_preco_id, CONTEUDO_JSON)
				VALUES ('CONTA_RECEBER', :codigo, NOW(), 'PROJURIS', 1, :filial, :valor, 0, :json)`, { codigo: Number(l.codigo), filial: Number(l.filial), valor, json }, t);
        }
        marcados.push(Number(l.codigo));
    }
    return marcados;
}

// ------------------------------------------------------------------------------------------- envio de um título

async function lerTitulo(codigo) {
    const [l] = await b.consultar(`SELECT cr.CODIGO AS codigo, cr.FILIAL AS filial, cr.VALOR AS valor, IFNULL(cr.VALOR_PAGO, 0) AS valor_pago,
		DATE_FORMAT(cr.DATA_PGTO, '%Y-%m-%d') AS data_pagamento, IFNULL(cr.DESCONTO, 0) AS desconto, IFNULL(cr.JUROS, 0) AS juros,
		IFNULL(cr.VALOR_MULTA, 0) AS multa, IFNULL(cr.ACRESCIMO, 0) AS acrescimo, IFNULL(cr.VALOR_ORIGINAL, 0) AS valor_original,
		IFNULL(cr.PARCELA, 0) AS parcela, DATE_FORMAT(cr.VENCIMENTO, '%Y-%m-%d') AS vencimento, IFNULL(cr.PARCIAL, 'N') AS parcial,
		TRIM(cr.DOCUMENTO) AS documento, cr.CLIENTE AS cliente, DATE_FORMAT(cr.DATA_LANCAMENTO, '%Y-%m-%d') AS lancamento,
		p.ID AS vinculo_id, p.PROJURIS_ID AS projuris_id, p.PARCELA_PROJURIS_ID AS parcela_id, p.JSON AS json,
		DATE_FORMAT(p.DATA_BAIXA, '%Y-%m-%d') AS data_baixa_projuris,
		cr.TIPO_RECEBIMENTO AS tipo_recebimento, tr.PROJURIS_ID AS tipo_projuris, tr.NOME AS tipo_nome,
		tr.CONTA AS conta, cm.PROJURIS_ID AS conta_projuris, cm.NOME AS conta_nome
		FROM ${FIN()}.ct_receb cr
		JOIN ${FIN()}.ct_receb_projuris p ON p.CONTA_RECEBER_ID = cr.CODIGO
		LEFT JOIN ${FIN()}.tip_rece tr ON tr.CODIGO = cr.TIPO_RECEBIMENTO
		LEFT JOIN ${FIN()}.ct_mvto cm ON cm.CODIGO = tr.CONTA
		WHERE cr.CODIGO = :codigo`, { codigo: Number(codigo) || 0 });
    if (!l) return null;
    return { ...l, data_pagamento: b.dataValida(l.data_pagamento), data_baixa_projuris: b.dataValida(l.data_baixa_projuris) };
}

/** Título do ProJuris atualizado (e gravado no vínculo). */
async function atualizarJson(conf, tit) {
    const json = await http.chamar(conf, `/adv-service/receita-despesa/${Number(tit.projuris_id)}`);
    await b.executar(`UPDATE ${FIN()}.ct_receb_projuris SET JSON = :json WHERE PROJURIS_ID = :id`, { json: JSON.stringify(json), id: Number(tit.projuris_id) });
    return json;
}

/** Conta e tipo de pagamento do ProJuris para o título (cadastro do SAX; na falta, os da própria parcela no ProJuris). */
function contaETipo(tit, parcela) {
    const problemas = [];
    let conta = /^\d+$/.test(texto(tit.conta_projuris)) ? Number(texto(tit.conta_projuris)) : 0;
    if (!conta && parcela && parcela.conta && Number(parcela.conta.chave) > 0) conta = Number(parcela.conta.chave);
    if (!conta) {
        problemas.push(tit.conta
            ? `a conta movimento ${tit.conta}${tit.conta_nome ? ` (${texto(tit.conta_nome)})` : ''} do tipo de recebimento não tem o código da conta no ProJuris`
            : `o tipo de recebimento ${tit.tipo_recebimento || '(vazio)'} do título não tem conta movimento`);
    }
    let tipo = c.tipoPagamento(tit.tipo_projuris);
    if (!tipo && parcela && parcela.pagamentoTipo) tipo = c.tipoPagamento(parcela.pagamentoTipo);
    if (!tipo) problemas.push(`o tipo de recebimento ${tit.tipo_recebimento}${tit.tipo_nome ? ` (${texto(tit.tipo_nome)})` : ''} não tem o tipo de pagamento do ProJuris`);
    return { conta, contaNome: parcela && parcela.conta ? parcela.conta.valor : undefined, tipo, problemas };
}

/** Valores da baixa: parcela do ProJuris, valor pago, desconto, juros (+ acréscimo) e multa separados. */
function valoresDaBaixa(tit, parcela) {
    const valorParcela = c.r2(parcela && c.numero(parcela.valorPagamento) > 0 ? c.numero(parcela.valorPagamento)
        : (Number(tit.valor_original) > 0 ? tit.valor_original : tit.valor));
    const valorBaixa = c.r2(tit.valor_pago);
    let descontos = c.r2(tit.desconto);
    let juros = c.r2(Number(tit.juros) + Number(tit.acrescimo));
    const multa = c.r2(tit.multa);
    const parcial = String(tit.parcial).toUpperCase() === 'S';
    // Título baixado sem juros/desconto informados (ex.: valor digitado a mais ou a menos): a diferença vai para juros
    // ou desconto, como o desktop fazia; na baixa parcial a diferença é o restante (o ProJuris cria a parcela nova)
    const diferenca = c.r2(valorBaixa - (valorParcela - descontos + juros + multa));
    if (!parcial && Math.abs(diferenca) > TOL) {
        if (diferenca > 0) juros = c.r2(juros + diferenca); else descontos = c.r2(descontos - diferenca);
    }
    const restante = c.r2(valorParcela - descontos + juros + multa - valorBaixa);
    return { valorParcela, valorBaixa, descontos, juros, multa, restante: restante > TOL ? restante : 0 };
}

function corpoBaixa(tit, json, parcela, ct, v) {
    const plano = json ? c.planoConta(json) : null;
    return {
        codigoReceitaDespesa: Number(tit.projuris_id),
        codigoPagamento: Number(tit.parcela_id),
        numeroParcela: Number(parcela && parcela.numeroParcela) || Number(tit.parcela) || 1,
        dataBaixa: c.dataParaMs(tit.data_pagamento),
        valorParcela: v.valorParcela,
        valorBaixa: v.valorBaixa,
        descontos: v.descontos,
        juros: v.juros,
        multa: v.multa,
        conta: { chave: ct.conta, ...(ct.contaNome ? { valor: ct.contaNome } : {}) },
        planoContaNatureza: 'RECEITA',
        ...(plano && plano.valor ? { descricaoItensPlanoConta: String(plano.valor) } : {}),
        pagamentoTipo: ct.tipo,
    };
}

function corpoEstorno(tit, json, parcela, ct, dataEstorno) {
    const plano = json ? c.planoConta(json) : null;
    const valor = c.r2(parcela && c.numero(parcela.valorPagamento) > 0 ? c.numero(parcela.valorPagamento) : (Number(tit.valor_original) > 0 ? tit.valor_original : tit.valor));
    return {
        totalRegistros: 1,
        totalValor: valor,
        pagarReceberBaixaWs: [{
            codigoReceitaDespesa: Number(tit.projuris_id),
            codigoPagarReceberBaixa: Number(tit.parcela_id),
            dataVencimento: c.dataParaMs(parcela && parcela.dataVencimento ? c.msParaData(parcela.dataVencimento) : tit.vencimento),
            dataBaixa: c.dataParaMs(tit.data_baixa_projuris),
            dataEstorno: c.dataParaMs(dataEstorno),
            valor,
            valorBaixa: 0,
            juros: 0,
            conta: { chave: ct.conta, ...(ct.contaNome ? { valor: ct.contaNome } : {}) },
            planoContaNatureza: 'RECEITA',
            situacao: 'ABERTO',
            ...(plano && plano.valor ? { descricaoItensPlanoConta: String(plano.valor) } : {}),
            ...(tit.documento ? { documento: String(tit.documento) } : {}),
        }],
    };
}

const jaBaixadoNoProJuris = (erro) => erro && erro.status === 412 && /pagamento\.baixado|j[aá] baixad/i.test(JSON.stringify(erro.corpo || erro.message || ''));

/** Recusa do ProJuris: confere se a parcela já está como queríamos (baixada / em aberto). */
async function jaEstaNoEstado(conf, tit, baixada) {
    try {
        const json = await atualizarJson(conf, tit);
        const p = c.parcela(json, tit.parcela_id);
        return p ? !!p.baixado === baixada : false;
    } catch (e) {
        return false;
    }
}

/**
 * Título do SAX que ficou com o restante de uma baixa parcial (sem vínculo, mesmo cliente e documento, valor do
 * restante, em aberto, criado depois do original). `preferido`: o código anotado na pendência pela baixa da web.
 */
async function acharTituloRestante(tit, restante, preferido = 0) {
    const linhas = await b.consultar(`SELECT cr.CODIGO AS codigo, IFNULL(cr.VALOR_PAGO, 0) AS valor_pago FROM ${FIN()}.ct_receb cr
		LEFT JOIN ${FIN()}.ct_receb_projuris p ON p.CONTA_RECEBER_ID = cr.CODIGO
		WHERE p.ID IS NULL AND cr.CODIGO > :codigo AND cr.CLIENTE = :cliente AND TRIM(cr.DOCUMENTO) = :documento
		  AND ABS(cr.VALOR - :restante) < 0.01 AND (cr.CODIGO = :preferido OR :preferido = 0)
		ORDER BY cr.CODIGO LIMIT 2`, { codigo: Number(tit.codigo), cliente: Number(tit.cliente) || 0, documento: texto(tit.documento), restante, preferido: Number(preferido) || 0 });
    return linhas.length === 1 ? linhas[0] : null;
}

/** Depois da baixa parcial: liga a parcela nova do ProJuris (restante) ao título do restante no SAX. */
async function vincularRestante(conf, tit, v, conteudo) {
    const json = await atualizarJson(conf, tit);
    const ligadas = new Set((await b.consultar(`SELECT PARCELA_PROJURIS_ID AS parcela FROM ${FIN()}.ct_receb_projuris WHERE PROJURIS_ID = :id`,
        { id: Number(tit.projuris_id) })).map((x) => Number(x.parcela)));
    const candidatas = c.parcelas(json).filter((p) => !p.baixado && !ligadas.has(Number(p.codigoPagamento)) && Math.abs(c.numero(p.valorPagamento) - v.restante) < 0.01);
    let restante = conteudo && conteudo.residual ? await acharTituloRestante(tit, v.restante, conteudo.residual) : null;
    if (!restante) restante = await acharTituloRestante(tit, v.restante);
    if (candidatas.length !== 1 || !restante) {
        return `baixa parcial enviada, mas o restante de R$ ${b.moeda(v.restante)} não foi ligado automaticamente (${candidatas.length !== 1 ? `${candidatas.length} parcela(s) candidata(s) no ProJuris` : 'título do restante não encontrado no MaestriaTech'}): ligue pelo "Vínculo ProJuris" do título do restante`;
    }
    const nova = candidatas[0];
    await b.inserir(`INSERT INTO ${FIN()}.ct_receb_projuris (CONTA_RECEBER_ID, PROJURIS_ID, PARCELA_PROJURIS_ID, JSON) VALUES (:conta, :id, :parcela, :json)`,
        { conta: Number(restante.codigo), id: Number(tit.projuris_id), parcela: Number(nova.codigoPagamento), json: JSON.stringify(json) });
    // O restante já foi baixado no SAX antes do vínculo: entra na fila agora
    if (Number(restante.valor_pago) > 0) await b.emTransacao(null, (t) => marcar(t, { codigos: [restante.codigo], evento: 'baixa' }));
    return `restante de R$ ${b.moeda(v.restante)} ligado ao título ${restante.codigo} (parcela ${nova.codigoPagamento} do ProJuris)`;
}

/**
 * Envia o estado do título ao ProJuris. Devolve { ok, acao: 'baixa'|'estorno'|'nenhuma', mensagem } ou lança ErroProJuris.
 */
async function enviarTitulo(conf, codigo, conteudo = {}) {
    const tit = await lerTitulo(codigo);
    if (!tit) return { ok: true, acao: 'nenhuma', mensagem: 'título excluído ou sem vínculo com o ProJuris: nada a enviar' };
    if (!(Number(tit.projuris_id) > 0) || !(Number(tit.parcela_id) > 0)) {
        return { ok: false, acao: 'nenhuma', mensagem: 'o vínculo do título com o ProJuris está sem o código do título ou da parcela (corrija em "Vínculo ProJuris")' };
    }
    const pago = Number(tit.valor_pago) > 0 && !!tit.data_pagamento;
    if (pago && tit.data_baixa_projuris) return { ok: true, acao: 'nenhuma', mensagem: 'já baixado no ProJuris' };
    if (!pago && !tit.data_baixa_projuris) return { ok: true, acao: 'nenhuma', mensagem: 'em aberto no MaestriaTech e no ProJuris: nada a enviar' };

    let json = c.lerJson(tit.json);
    if (!json || !c.parcela(json, tit.parcela_id)) json = await atualizarJson(conf, tit);
    const parcela = c.parcela(json, tit.parcela_id);
    const ct = contaETipo(tit, parcela);
    if (ct.problemas.length) return { ok: false, acao: pago ? 'baixa' : 'estorno', mensagem: `Não enviado: ${ct.problemas.join('; ')}.` };

    if (pago) {
        const v = valoresDaBaixa(tit, parcela);
        const corpo = corpoBaixa(tit, json, parcela, ct, v);
        let observacao = '';
        try {
            await http.chamar(conf, '/adv-service/pagamento/baixa-unitaria', { metodo: 'POST', corpo, repetirEmFalha: false });
        } catch (erro) {
            if (!(erro instanceof http.ErroProJuris) || !(jaBaixadoNoProJuris(erro) || (erro.status >= 400 && erro.status < 500 && await jaEstaNoEstado(conf, tit, true)))) throw erro;
            observacao = ' (o ProJuris já estava com a parcela baixada)';
        }
        await b.executar(`UPDATE ${FIN()}.ct_receb_projuris SET DATA_BAIXA = :data WHERE ID = :id`, { data: tit.data_pagamento, id: tit.vinculo_id });
        let extra = '';
        if (v.restante > 0 && !observacao) extra = `; ${await vincularRestante(conf, tit, v, conteudo)}`;
        return {
            ok: true, acao: 'baixa', corpo,
            mensagem: `baixa enviada${observacao}: R$ ${b.moeda(v.valorBaixa)} em ${b.dataBr(tit.data_pagamento)} (desconto ${b.moeda(v.descontos)}, juros ${b.moeda(v.juros)}, multa ${b.moeda(v.multa)})${extra}`,
        };
    }

    const dataEstorno = b.dataValida(conteudo && conteudo.data_estorno) || b.agora().data;
    const corpo = corpoEstorno(tit, json, parcela, ct, dataEstorno);
    let observacao = '';
    try {
        await http.chamar(conf, '/adv-service/pagamento/estorno', { metodo: 'POST', corpo, repetirEmFalha: false });
    } catch (erro) {
        if (!(erro instanceof http.ErroProJuris) || !(erro.status >= 400 && erro.status < 500 && await jaEstaNoEstado(conf, tit, false))) throw erro;
        observacao = ' (o ProJuris já estava com a parcela em aberto)';
    }
    await b.executar(`UPDATE ${FIN()}.ct_receb_projuris SET DATA_BAIXA = NULL WHERE ID = :id`, { id: tit.vinculo_id });
    return { ok: true, acao: 'estorno', corpo, mensagem: `estorno enviado${observacao} com data de ${b.dataBr(dataEstorno)}` };
}

// ------------------------------------------------------------------------------------------- processamento da fila

/** Trava nomeada (uma fila por banco do cliente): duas rotinas da web não processam ao mesmo tempo. */
async function comTrava(trabalho) {
    const nome = `${P()}_saxweb_projuris_fila`;
    const trava = await db_principal.transaction();
    try {
        const [r] = await db_principal.query('SELECT GET_LOCK(:nome, 0) AS ok', { type: QueryTypes.SELECT, replacements: { nome }, transaction: trava });
        if (Number(r.ok) !== 1) return { ocupado: true, processadas: 0, enviadas: 0, erros: 0, itens: [] };
        return await trabalho();
    } finally {
        await db_principal.query('SELECT RELEASE_LOCK(:nome)', { replacements: { nome }, transaction: trava }).catch(() => {});
        await trava.commit().catch(() => {});
    }
}

/** Pendência com erro pode ser tentada de novo sozinha? (até 5 vezes, com espera crescente: 10, 20, 40, 80 min) */
function podeRepetir(p, conteudo, agora = Date.now()) {
    if (!texto(p.resultado)) return true;
    const n = Number(conteudo.tentativas) || 0;
    if (n >= MAX_TENTATIVAS_AUTOMATICAS) return false;
    const ultima = p.data_integracao ? Date.parse(String(p.data_integracao).replace(' ', 'T')) : 0;
    return !ultima || agora - ultima >= 10 * 60000 * 2 ** Math.max(0, n - 1);
}

/** Usuário fictício das rotinas (auditoria/log do desktop). */
const reqSistema = (req) => req || { userId: 0, headers: {}, origemAuditoria: 'MaestriaTech PROJURIS' };

/**
 * Processa a fila. opcoes: { empresaId, ids (pendências escolhidas na tela), manual (tela: tenta mesmo as com erro),
 * req (usuário da tela) }. Devolve { processadas, enviadas, erros, itens }.
 */
async function processar({ empresaId = 0, ids = [], manual = false, req = null } = {}) {
    return comTrava(async () => {
        const filtros = ["API = 'PROJURIS'", "OBJETO = 'CONTA_RECEBER'"];
        const repl = {};
        if (Number(empresaId) > 0) { filtros.push('EMPRESA_ID = :empresa'); repl.empresa = Number(empresaId); }
        const lista = (ids || []).map(Number).filter((n) => n > 0);
        if (lista.length) { filtros.push('ID IN (:ids)'); repl.ids = lista; }
        const pendencias = await b.consultar(`SELECT ID AS id, ID_OBJETO AS codigo, EMPRESA_ID AS empresa, RESULTADO AS resultado,
			CONTEUDO_JSON AS conteudo, DATE_FORMAT(DATA_INTEGRACAO, '%Y-%m-%d %H:%i:%s') AS data_integracao
			FROM ${PRI()}.pendencias_integracao WHERE ${filtros.join(' AND ')} ORDER BY PRIORIDADE, DATA_CADASTRO, ID LIMIT ${POR_RODADA}`, repl);
        const resumo = { processadas: 0, enviadas: 0, erros: 0, itens: [] };
        const confs = new Map();
        for (const p of pendencias) {
            const conteudo = c.lerJson(p.conteudo) || {};
            if (!manual && !podeRepetir(p, conteudo)) continue;
            resumo.processadas += 1;
            let conf = confs.get(p.empresa);
            if (conf === undefined) { conf = await http.configuracao(p.empresa); confs.set(p.empresa, conf); }
            let r;
            try {
                if (!conf || !conf.ativo) r = { ok: false, mensagem: 'A integração com o ProJuris está desligada nesta empresa.' };
                else r = await enviarTitulo(conf, p.codigo, conteudo);
            } catch (erro) {
                r = { ok: false, mensagem: erro instanceof http.ErroProJuris ? `Não enviado: ${erro.message}.` : `Erro ao enviar: ${erro.message}` };
                if (!(erro instanceof http.ErroProJuris)) console.error('[projuris] fila:', erro);
            }
            const item = { id: p.id, titulo: Number(p.codigo), empresa: Number(p.empresa), ok: r.ok, acao: r.acao || '', mensagem: r.mensagem };
            resumo.itens.push(item);
            if (r.ok) {
                resumo.enviadas += 1;
                await b.executar(`DELETE FROM ${PRI()}.pendencias_integracao WHERE ID = :id`, { id: p.id });
                if (r.acao !== 'nenhuma') {
                    await auditoria.logDesktop(reqSistema(req), '5', `O OBJETO CONTA_RECEBER - ID: ${p.codigo} -ProJuris- FOI INTEGRADO COM SUCESSO (MaestriaTech): ${r.mensagem}`.slice(0, 1000));
                }
            } else {
                resumo.erros += 1;
                const novo = { ...conteudo, tentativas: (Number(conteudo.tentativas) || 0) + 1 };
                await b.executar(`UPDATE ${PRI()}.pendencias_integracao SET RESULTADO = :resultado, DATA_INTEGRACAO = NOW(), ID_USUARIO = :usuario, CONTEUDO_JSON = :json
					WHERE ID = :id`, { resultado: String(r.mensagem).slice(0, 2000), usuario: req && Number(req.userId) > 0 ? Number(req.userId) : null, json: JSON.stringify(novo), id: p.id });
            }
        }
        return resumo;
    });
}

module.exports = {
    API, OBJETO, marcar, processar, enviarTitulo, empresasLigadas, limparCache, valoresDaBaixa, corpoBaixa, corpoEstorno, contaETipo,
    acharTituloRestante, podeRepetir, lerTitulo, atualizarJson,
};
