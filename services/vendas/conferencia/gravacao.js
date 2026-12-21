const filiais = require('../../../utils/filiais_usuario');
const auditoria = require('../../../utils/auditoria');
const c = require('./comum');
const ctx = require('./contexto');
const ped = require('./pedidos');
const trava = require('./trava');
const autorizacao = require('./autorizacao');
const { historicoSeparacao } = require('./abertura');
const { sessaoDoUsuario, chaveDe } = require('./sessao');
const movimento = require('../movimento_pro_orca');

/*
 * Gravação final da conferência numa transação no servidor (plano 3.3, itens 57-76; SeparPedidoComLeitor.pas
 * btnGravarClick e repositorio_separacao.dart gravar):
 *   1. idempotência: a sessão que já terminou com o mesmo id_gravacao devolve a resposta gravada;
 *   2. trava (chave), pedido e itens com FOR UPDATE, comparados com a foto da abertura → 409 alterado_por_fora;
 *   3. quantidades revalidadas (≥ 0, acima do vendido só com SEPAR_SUPERIOR, lote/série não muda, Round(x*100000));
 *   4. permissões: 580.02 (encerrar, do operador ou autorização), 019.19 (setor), 433.113 (volumes), estoque
 *      (ESTOQUE_ZERADO ou 019.20 + confirmação, funEstoqueGeral como o SAX Separação);
 *   5. conferência às cegas: com diferença, só grava com finalizar_com_diferenca = true (o conferente escolheu
 *      finalizar) e cada diferença vai para xlog.conferencia_diferenca;
 *   6. grava cad_orca, pro_orca, status + log_status, carrinho e movimentos do celular, volumes da cotação de frete
 *      (com a linha no histórico de observações do pedido), logs do desktop, sessão, e solta a trava;
 *   7. depois do commit: log_alteracao do pedido (Parâmetros > Log de usuário) e o modelo de etiqueta dos volumes.
 */

const arred5 = (v) => Math.round(c.n(v) * 100000) / 100000;
const centMilesimos = (v) => Math.round(c.n(v) * 100000);
const limite = (i) => c.arred(i.q - i.m);
const falta = (i, sep) => Math.max(0, c.arred(limite(i) - sep));

/** SIT_SEPAR depois da gravação (regras/situacao_separacao.dart): N nada, P falta algum item, I completa. */
function calcularSitSepar(itens) {
	const total = itens.reduce((s, i) => s + i.sep_final, 0);
	if (Math.abs(total) <= c.EPSILON) return 'N';
	if (itens.some((i) => falta(i, i.sep_final) > c.EPSILON)) return 'P';
	return 'I';
}
const separacaoCompleta = (itens) => itens.length > 0 && itens.every((i) => i.sep_final >= i.q - c.EPSILON || falta(i, i.sep_final) <= c.EPSILON);

/** Estoque do setor (TEstoqueReal.funEstoqueGeral): soma de ESTOQUE × FATOR_QTDE ÷ fator da unidade de saída ÷ fator do item. */
async function estoqueDoItem(produto, fatorItem, setor, t = null) {
	const est = await c.primeira(`SELECT COALESCE(SUM(PS.ESTOQUE * PS.FATOR_QTDE), 0) AS ESTOQUE FROM ${c.PRI()}.prod_setor PS
		WHERE PS.PRODUTO = :p AND PS.LIG_COD_REFERENCIA = 0${setor > 0 ? ' AND PS.SETOR = :s' : ''}`, { p: produto, s: setor }, t);
	const un = await c.primeira(`SELECT FATOR_QTDE FROM ${c.PUB()}.unid_prod WHERE PRODUTO = :p AND PADR_SAI = 'S' LIMIT 1`, { p: produto }, t);
	const fatorSaida = c.n(un && un.FATOR_QTDE) > 0 ? c.n(un.FATOR_QTDE) : 1;
	return c.arred(c.n(est && est.ESTOQUE) / fatorSaida / (fatorItem > 0 ? fatorItem : 1));
}
async function itensSemEstoque(itens, setor, t = null) {
	const lista = [];
	for (const i of itens) {
		if (i.ls || i.sep_final <= c.EPSILON || !i.alterado) continue;
		const estoque = await estoqueDoItem(i.p, i.f, setor, t);
		if (i.sep_final > estoque + c.EPSILON) lista.push({ sequencia: i.s, produto: i.p, descricao: i.d, separado: i.sep_final, estoque });
	}
	return lista;
}

/**
 * Itens da gravação: a foto da abertura com a quantidade enviada (não enviado = mantém o separado; às cegas = 0, pois
 * o conferente conta do zero). Lista os problemas para o 422.
 */
function montarItens(dados, enviados, separarAcima) {
	const porSeq = new Map();
	const problemas = [];
	for (const e of Array.isArray(enviados) ? enviados : []) {
		const seq = c.int(e && e.sequencia);
		if (!dados.itens.some((i) => i.s === seq)) { problemas.push(`item ${seq || '?'}: não é do pedido`); continue; }
		const q = e.qtde_separada;
		if (q === null || q === undefined || q === '' || !Number.isFinite(Number(String(q).replace(',', '.')))) { problemas.push(`item ${seq}: quantidade separada inválida`); continue; }
		porSeq.set(seq, arred5(q));
	}
	const itens = dados.itens.map((i) => {
		let sep = porSeq.has(i.s) ? porSeq.get(i.s) : (dados.cega ? 0 : i.sep);
		if (i.ls) {
			// Lote/série: a quantidade é separada com os lotes (SAX desktop / SAX Web); aqui não muda
			if (porSeq.has(i.s) && !dados.cega && Math.abs(sep - i.sep) > c.EPSILON) problemas.push(`item ${i.s} (${i.d}): produto com lote/série não é separado no MaestriaTech Separação`);
			sep = i.sep;
		}
		if (sep < -c.EPSILON) problemas.push(`item ${i.s} (${i.d}): quantidade negativa`);
		const lido = Math.max(0, sep);
		if (!i.ls && !separarAcima && sep > limite(i) + c.EPSILON) {
			// Às cegas, ler a mais é diferença (409 diferenca_cega com o lido); se finalizar, grava até o vendido
			if (dados.cega) sep = limite(i);
			else problemas.push(`item ${i.s} (${i.d}): separado ${c.formatarQtde(sep)} passa do vendido (${c.formatarQtde(limite(i))})`);
		}
		return { ...i, lido, sep_final: Math.max(0, sep), alterado: Math.abs(sep - i.sep) > c.EPSILON };
	});
	return { itens, problemas };
}

/** Diferenças da conferência às cegas: lido × esperado (vendido menos o já movimentado) de cada item sem lote/série. */
function diferencasCegas(itens) {
	const lidoDe = (i) => (i.lido === undefined ? i.sep_final : i.lido);
	return itens.filter((i) => !i.ls && Math.abs(lidoDe(i) - limite(i)) > c.EPSILON).map((i) => ({
		sequencia: i.s, produto: i.p, descricao: i.d, unidade: i.u, esperado: limite(i), lido: lidoDe(i), diferenca: c.arred(lidoDe(i) - limite(i)),
	}));
}
async function gravarDiferencas(t, req, tr, lista, finalizou) {
	const { estacao } = c.estacao(req);
	const apelido = await c.apelidoDe(req.userId, t);
	for (const d of lista) {
		await c.executar(`INSERT INTO ${c.XLOG()}.conferencia_diferenca (SESSAO_ID, DATA_HORA, ORCAMENTO, EMPRESA_ID, USUARIO_ID, APELIDO, ESTACAO, SEQUENCIA, PRODUTO, QTDE_ESPERADA, QTDE_LIDA, DIFERENCA, FINALIZOU)
			VALUES (:sessao, NOW(), :pedido, :empresa, :usuario, :apelido, :estacao, :seq, :produto, :esperado, :lido, :dif, :fin)`, {
			sessao: tr.sessao_id, pedido: tr.pedido, empresa: tr.empresa, usuario: Number(req.userId) || 0, apelido: c.cortar(apelido, 20), estacao: estacao || tr.estacao,
			seq: d.sequencia, produto: d.produto, esperado: d.esperado, lido: d.lido, dif: d.diferenca, fin: finalizou ? 'S' : 'N',
		}, t);
	}
}

/** Volumes enviados, conferidos (os quatro campos > 0; caixa padronizada preenche as medidas que faltam). */
async function montarVolumes(req, lista, empresa) {
	if (lista === null || lista === undefined) return { volumes: null, problemas: [] };
	if (!Array.isArray(lista)) return { volumes: null, problemas: ['volumes: envie uma lista (ou null para não mexer nos volumes)'] };
	if (lista.length > 999) return { volumes: null, problemas: ['volumes: no máximo 999'] };
	const caixas = new Map((lista.some((v) => v && v.caixa_padrao_id) ? await ctx.caixasPadrao(req, empresa.filial) : []).map((x) => [x.id, x]));
	const fatorUnidade = empresa.unidade_dimensao === 'm' ? 0.01 : 1; // caixa em cm; integração em metros
	const problemas = [];
	const volumes = lista.map((v, k) => {
		const caixaId = c.inteiro(v && v.caixa_padrao_id) || null;
		const caixa = caixaId ? caixas.get(caixaId) : null;
		if (caixaId && !caixa) problemas.push(`volume ${k + 1}: caixa padronizada ${caixaId} não existe, está inativa ou é de outra empresa`);
		const medida = (campo) => (c.n(v && v[campo]) > 0 ? c.n(v[campo]) : (caixa ? c.arred(caixa[campo] * fatorUnidade, 4) : 0));
		const vol = { peso: c.arred(c.n(v && v.peso), 2), largura: c.arred(medida('largura'), 2), altura: c.arred(medida('altura'), 2), comprimento: c.arred(medida('comprimento'), 2), caixa: caixa ? (caixa.codigo && !caixa.nome.toLowerCase().includes(caixa.codigo.toLowerCase()) ? `${caixa.codigo} - ${caixa.nome}` : caixa.nome) : null, caixa_padrao_id: caixa ? caixa.id : null };
		const faltam = [['peso', 'Peso'], ['largura', 'Largura'], ['altura', 'Altura'], ['comprimento', 'Comprimento']].filter(([cp]) => !(vol[cp] > 0)).map(([, r]) => r);
		if (faltam.length) problemas.push(`volume ${k + 1}: ${faltam.join(', ')}`);
		return vol;
	});
	return { volumes, problemas };
}

/** Grava os volumes como o desktop (uFrmCotacaoVolumes.btnGravarClick, sem cotar o frete). */
async function gravarVolumes(t, pedido, volumes) {
	const atual = await c.primeira(`SELECT MIN(ID) AS ID FROM ${c.PRI()}.cotacao_frete_pedido WHERE PEDIDO_ID = :p`, { p: pedido }, t);
	let id = Number(atual && atual.ID) || 0;
	if (!id) {
		id = await c.inserir(`INSERT INTO ${c.PRI()}.cotacao_frete_pedido (PEDIDO_ID, API, REQUISICAO_JSON, RESPOSTA_JSON, DATA, VALOR, COTACAO_SELECIONADA_ID, DATA_PREVISAO_ENTREGA,
			TRANSPORTADORA_ID, COTACAO_MANUAL, NUMERO_COTACAO_MANUAL, OBSERVACAO_MANUAL) VALUES (:p, 'DATAFRETE', '', '', NULL, 0, '', NULL, 0, 'N', '', '')`, { p: pedido }, t);
	} else {
		await c.primeira(`SELECT ID FROM ${c.PRI()}.cotacao_frete_pedido WHERE ID = :id FOR UPDATE`, { id }, t);
	}
	await c.executar(`DELETE FROM ${c.PRI()}.item_cotacao_frete_pedido WHERE COTACAO_FRETE_PEDIDO_ID = :id`, { id }, t);
	let item = 0;
	for (const v of volumes) {
		item += 1;
		// CAIXA_PADRAO_ID: caixa padronizada escolhida (nulo = medidas à mão); o cadastro de caixas conta como uso
		await c.executar(`INSERT INTO ${c.PRI()}.item_cotacao_frete_pedido (COTACAO_FRETE_PEDIDO_ID, ITEM, PESO, LARGURA, ALTURA, COMPRIMENTO, CAIXA_PADRAO_ID) VALUES (:id, :item, :peso, :l, :a, :c, :caixa)`,
			{ id, item, peso: v.peso, l: v.largura, a: v.altura, c: v.comprimento, caixa: v.caixa_padrao_id || null }, t);
	}
}

/** "Volumes conferidos por Fulano em 17/11/2026 15:20: 3 volumes — 1) 12,5 kg, 40×30×20 cm; 2) ..." (obs_orc, até 600). */
function textoVolumes(apelido, quando, volumes, unidade) {
	const cab = `Volumes conferidos por ${apelido} em ${movimento.dataHoraBr(quando)}: `;
	if (!volumes.length) return `${cab}nenhum volume`;
	const qtd = `${volumes.length} ${volumes.length === 1 ? 'volume' : 'volumes'}`;
	const partes = volumes.map((v, k) => `${k + 1}) ${v.caixa ? `${v.caixa}, ` : ''}${c.formatarQtde(v.peso, 2)} kg, ${c.formatarQtde(v.comprimento, 2)}×${c.formatarQtde(v.largura, 2)}×${c.formatarQtde(v.altura, 2)} ${unidade}`);
	const texto = `${cab}${qtd} — ${partes.join('; ')}`;
	return texto.length <= 600 ? texto : `${texto.slice(0, 597)}...`;
}

/** Modelo de etiqueta dos volumes: o da empresa (etiqueta_modelo_separacao), senão o padrão de pedido por volume. */
async function modeloEtiquetaVolumes(filial) {
	try {
		const p = await c.primeira(`SELECT etiqueta_modelo_separacao AS M FROM ${c.PRI()}.empresa_parametros WHERE empresa_id = :f`, { f: filial });
		const escolhido = Number(p && p.M) || 0;
		if (escolhido > 0) {
			const m = await c.primeira(`SELECT ID, NOME FROM ${c.PUB()}.etiqueta_modelo WHERE ID = :id AND ORIGEM = 'PEDIDO' AND UNIDADE = 'VOLUME' AND ATIVO = 'S' AND (FILIAL IS NULL OR FILIAL = :f)`, { id: escolhido, f: filial });
			if (m) return { modelo_id: Number(m.ID), nome: c.texto(m.NOME) };
		}
	} catch (e) {
		if (!c.tabelaNaoExiste(e) && !c.colunaNaoExiste(e)) throw e;
	}
	try {
		const r = await c.primeira(`SELECT ID, NOME FROM ${c.PUB()}.etiqueta_modelo WHERE ORIGEM = 'PEDIDO' AND UNIDADE = 'VOLUME' AND ATIVO = 'S' AND (FILIAL IS NULL OR FILIAL = :f)
			ORDER BY (PADRAO = 'S') DESC, (FILIAL = :f) DESC, (SISTEMA = 'S') ASC, ID LIMIT 1`, { f: filial });
		return r ? { modelo_id: Number(r.ID), nome: c.texto(r.NOME) } : null;
	} catch (e) {
		if (c.tabelaNaoExiste(e)) return null;
		throw e;
	}
}

/** Fim da conferência com carrinho (repositorio_separacao.dart _gravarConferencia), dentro da transação. */
async function gravarCarrinho(t, req, tr, empresa, itens, fim) {
	const cs = tr.dados.carrinho;
	const ids = cs.movimentos || [];
	const usuario = Number(req.userId) || 0;
	if (ids.length) {
		await c.executar(`UPDATE ${c.PRI()}.movimento_pro_orca SET QTDE_SEPARADA_EFETIVA = COALESCE((SELECT QTDE_SEPARADA FROM ${c.PRI()}.pro_orca WHERE CODIGO = PRO_ORCA_ID), 0),
			QTDE_SEPARADA = GREATEST(COALESCE(QTDE_SEPARADA, 0), QTDE_SEPARADA_EFETIVA), DATA_REGISTRO = NOW()${fim ? ", SITUACAO = 'AL'" : ''} WHERE ID IN (:ids)`, { ids }, t);
	}
	const faltam = itens.filter((i) => falta(i, i.sep_final) > c.EPSILON).length;
	const rot = ped.rotulo(empresa);
	if (fim) {
		await c.executar(`UPDATE ${c.PRI()}.caixa_carrinho SET situacao = 'L', usuario_atual_id = NULL, pedido_atual_id = NULL, data_vinculo = NULL, data_alteracao = NOW() WHERE id = :id`, { id: cs.id }, t);
	}
	await c.executar(`UPDATE ${c.PRI()}.caixa_carrinho_historico SET data_fim = NOW(), status = 'FINALIZADO', observacao = :obs WHERE id = :id`, {
		id: cs.historico_id,
		obs: fim
			? `Conferência concluída no MaestriaTech Separação pelo usuário ID ${usuario}; ${rot.toLowerCase()} liberado. Itens pendentes: ${faltam}`
			: `Conferência parcial gravada no MaestriaTech Separação pelo usuário ID ${usuario}; o ${rot.toLowerCase()} continua aguardando conferência. Itens pendentes: ${faltam}`,
	}, t);
	await historicoSeparacao(t, tr.pedido, cs.sequencia || 1, usuario, fim ? 'CONFERENCIA' : 'CONFERENCIA_PARCIAL_SAX_SEPARACAO', 'A', fim ? 'AL' : 'A', fim
		? `Quantidades efetivas conferidas no MaestriaTech Separação (${ids.length} itens). Separação alterada para Aguardando Liberação; ${rot} ${cs.codigo} liberado. Itens pendentes: ${faltam}.`
		: `Conferência parcial gravada no MaestriaTech Separação. Itens pendentes: ${faltam}.`);
}

const ROTULOS_AUDITORIA = { sit_separ: 'Situação da separação', status: 'Status', setor: 'Setor' };
const SIT_SEPAR_TEXTO = { N: 'Não separado', P: 'Separado em parte', I: 'Separado' };
const sitTexto = (v) => SIT_SEPAR_TEXTO[v] || v;

/** POST /conferencia/sessoes/:id/gravar */
async function gravar(req, sessaoId, corpo = {}) {
	await c.exigirPermissao(req, '019.35', 'separar e conferir pedidos com leitor no MaestriaTech Separação');
	c.marcarOrigem(req);
	const id = c.inteiro(sessaoId);
	const idGravacao = c.texto(corpo.id_gravacao);
	if (!idGravacao || idGravacao.length > 64) throw new c.ErroConferencia(422, 'campos_invalidos', 'Informe o identificador da gravação (id_gravacao, UUID gerado pelo MaestriaTech Separação).');

	// Idempotência: a mesma gravação repetida (tempo esgotado, rede) devolve o resultado já gravado
	const s = await sessaoDoUsuario(req, id);
	const feita = await c.primeira(`SELECT ID_GRAVACAO, RESPOSTA FROM ${c.XLOG()}.separacao_sessao WHERE ID = :id`, { id }).catch((e) => {
		if (c.colunaNaoExiste(e)) throw new c.ErroConferencia(503, 'sem_script', 'Esta base ainda não tem as colunas da gravação da conferência. Peça ao suporte para aplicar o script do banco (script_conferencia_api.sql).');
		throw e;
	});
	if (feita && feita.ID_GRAVACAO && feita.ID_GRAVACAO === idGravacao && feita.RESPOSTA) return { ...JSON.parse(feita.RESPOSTA), repetida: true };
	if (feita && feita.ID_GRAVACAO && s.RESULTADO !== 'A') throw new c.ErroConferencia(409, 'trava_perdida', 'Esta conferência já foi gravada. Abra o pedido de novo para conferir mais.');

	const modo = c.texto(corpo.modo) === 'encerrar' ? 'encerrar' : 'normal';
	const t = await c.transacao();
	let resposta;
	let antes;
	let depois;
	let diferencasRecusadas = null;
	let trCega = null;
	try {
		const tr = await trava.conferir(t, id, chaveDe(req, corpo), req.userId);
		if (!(await filiais.liberada(req, tr.empresa))) throw new c.ErroConferencia(404, 'sessao_nao_encontrada', `Conferência ${id} não encontrada.`);
		const d = tr.dados;
		const pedido = tr.pedido;
		const empresa = await ctx.empresa(tr.empresa, t);
		const params = await ctx.parametrosSistema(t);
		const usuario = { codigo: Number(req.userId) || 0, apelido: await c.apelidoDe(req.userId, t) };

		// Concorrência: pedido cancelado/faturado ou item alterado por fora desde a abertura
		const cab = await c.primeira(`SELECT SITUACAO, SIT_SEPAR, STATUS, SETOR FROM ${c.PRI()}.cad_orca WHERE CODIGO = :p FOR UPDATE`, { p: pedido }, t);
		if (!cab) throw new c.ErroConferencia(409, 'alterado_por_fora', `O pedido ${pedido} não existe mais. Nada foi gravado.`, { itens: [] });
		if (['CA', 'FI', 'BM'].includes(c.texto(cab.SITUACAO))) throw new c.ErroConferencia(409, 'alterado_por_fora', `O pedido ${pedido} foi cancelado ou faturado enquanto era separado. Nada foi gravado.`, { itens: [] });
		const atuais = await c.consultar(`SELECT SEQUENCIA, QUANTIDADE, QTDE_MOV, QTDE_SEPARADA FROM ${c.PRI()}.pro_orca WHERE ORCAMENTO = :p FOR UPDATE`, { p: pedido }, t);
		const porSeq = new Map(atuais.map((r) => [Number(r.SEQUENCIA), r]));
		const mudou = [];
		for (const i of d.itens) {
			const r = porSeq.get(i.s);
			if (!r) { mudou.push({ sequencia: i.s, descricao: i.d, motivo: 'saiu do pedido' }); continue; }
			if (Math.abs(c.n(r.QUANTIDADE) - i.q) > 0.00001 || Math.abs(c.n(r.QTDE_MOV) - i.m) > 0.00001 || Math.abs(c.n(r.QTDE_SEPARADA) - i.sep) > 0.00001) {
				mudou.push({ sequencia: i.s, descricao: i.d, motivo: 'alterado' });
			}
		}
		if (mudou.length) {
			throw new c.ErroConferencia(409, 'alterado_por_fora', `O pedido ${pedido} foi alterado por fora (ex.: no MaestriaTech desktop) durante a separação: ${mudou.map((m) => `item ${m.sequencia} (${m.descricao})${m.motivo === 'saiu do pedido' ? ' saiu do pedido' : ''}`).join('; ')}. Nada foi gravado; abra o pedido de novo.`, { itens: mudou });
		}

		const { itens, problemas } = montarItens(d, corpo.itens, params.separar_acima);
		const vol = await montarVolumes(req, corpo.volumes, empresa);
		problemas.push(...vol.problemas);

		// Setor: o da sessão (trocado por /setor) ou o enviado, com as regras da troca
		let setor = d.setor || { codigo: 0, nome: '' };
		if (corpo.setor !== undefined && corpo.setor !== null && c.inteiro(corpo.setor) !== Number(setor.codigo)) {
			if (empresa.setor_padrao > 0) problemas.push(`setor: fixo nesta empresa (setor ${empresa.setor_padrao})`);
			else {
				const novo = await ctx.setor(c.inteiro(corpo.setor), t);
				if (c.inteiro(corpo.setor) > 0 && novo.codigo !== c.inteiro(corpo.setor)) problemas.push(`setor: ${c.inteiro(corpo.setor)} não existe ou está inativo`);
				else {
					await c.exigirPermissao(req, '019.19', 'alterar o setor na separação');
					setor = novo;
				}
			}
		}
		if (problemas.length) throw new c.ErroConferencia(422, 'campos_invalidos', `Não foi gravado: ${problemas.join('; ')}.`, { problemas });

		const completa = separacaoCompleta(itens);
		const encerrar = modo === 'encerrar' && !completa;
		const sit = encerrar ? 'I' : calcularSitSepar(itens);
		const terminou = completa || encerrar;
		const mudarStatus = terminou && empresa.status_finalizada !== 0;

		// Permissões da gravação
		let autorizador = null;
		if (encerrar && !(await c.temPermissao(req, '580.02'))) {
			const token = corpo.autorizacoes && corpo.autorizacoes['580.02'];
			if (!token) {
				const e = await c.erroPermissao('580.02', 'encerrar a separação sem separar todos os produtos do pedido');
				e.dados.autorizavel = true;
				throw e;
			}
			autorizador = await autorizacao.consumir(t, token, { permissao: '580.02', usuarioId: usuario.codigo, sessaoId: id, pedido });
		}
		if (vol.volumes) await c.exigirPermissao(req, '433.113', 'informar volumes na cotação de frete');

		// Conferência às cegas: com diferença, só grava se o conferente escolheu finalizar
		const diferencas = d.cega ? diferencasCegas(itens) : [];
		if (diferencas.length && !c.marcado(corpo.finalizar_com_diferenca)) {
			diferencasRecusadas = diferencas;
			trCega = tr;
			throw new c.ErroConferencia(409, 'diferenca_cega', `A conferência tem ${diferencas.length} ${diferencas.length === 1 ? 'item com diferença' : 'itens com diferença'}. Confira de novo ou finalize assim mesmo.`, { diferencas });
		}

		// Estoque do setor (funEstoqueGeral): sem estoque grava só com ESTOQUE_ZERADO ou 019.20, e com a confirmação
		const semEstoque = await itensSemEstoque(itens, Number(setor.codigo) || 0, t);
		if (semEstoque.length) {
			const pode = empresa.estoque_zerado || await c.temPermissao(req, '019.20');
			if (!pode) {
				const nome = await c.nomePermissao('019.20');
				throw new c.ErroConferencia(409, 'sem_estoque', `Algum produto não tem estoque suficiente ${setor.codigo ? `no setor ${setor.codigo} - ${setor.nome}` : 'na empresa'} para a separação informada. Para gravar é preciso a permissão ${nome} (019.20).`, { itens: semEstoque, pode_gravar: false, precisa_confirmar: false, permissao: '019.20' });
			}
			if (!c.marcado(corpo.confirmar_sem_estoque)) {
				throw new c.ErroConferencia(409, 'sem_estoque', `Algum produto não tem estoque suficiente ${setor.codigo ? `no setor ${setor.codigo} - ${setor.nome}` : 'na empresa'}. Confirme para gravar assim mesmo.`, { itens: semEstoque, pode_gravar: true, precisa_confirmar: true });
			}
		}

		antes = { sit_separ: sitTexto(c.texto(cab.SIT_SEPAR)), status: Number(cab.STATUS) || 0, setor: Number(cab.SETOR) || 0 };

		// Gravação (mesma ordem e textos do SAX Separação)
		await c.executar(`UPDATE ${c.PRI()}.cad_orca SET SIT_SEPAR = :sit, SETOR = :setor${sit === 'N' ? ', DATA_INICIO_SEPARACAO = NULL' : ''} WHERE CODIGO = :p`, { sit, setor: Number(setor.codigo) || 0, p: pedido }, t);
		for (const i of itens) {
			if (i.ls || !i.alterado) continue;
			await c.executar(`UPDATE ${c.PRI()}.pro_orca SET QTDE_SEPARADA = (CAST(:v AS SIGNED) / 100000) WHERE ORCAMENTO = :p AND SEQUENCIA = :s`, { v: centMilesimos(i.sep_final), p: pedido, s: i.s }, t);
			await c.logDesktop(t, req, usuario.apelido, '5', `ATUALIZAÇÃO DA QUANTIDADE SEPARADA COM LEITOR; PEDIDO=${pedido}; SEQUENCIA=${i.s}; QTDE_SEPARADA=${c.formatarQtde(i.sep_final, empresa.casas_qtde)} (MaestriaTech Separação)`);
		}
		let statusTrocado = null;
		if (mudarStatus) {
			// Troca do status com a linha do "Log de status" (rotina única; o texto do desktop vai como origem)
			statusTrocado = await require('../status_pedido').trocar(t, {
				codigo: pedido, para: empresa.status_finalizada, apelido: usuario.apelido, computador: req.computadorAuditoria,
				origem: `ATUALIZAÇÃO DE STATUS AUTOMÁTICA NA SEPARAÇÃO DO PEDIDO (conferência no MaestriaTech Separação por ${usuario.apelido})`,
			});
		}
		if (d.carrinho) await gravarCarrinho(t, req, tr, empresa, itens, terminou);

		let observacaoVolumes = null;
		if (vol.volumes) {
			await gravarVolumes(t, pedido, vol.volumes);
			const peso = vol.volumes.reduce((x, v) => x + v.peso, 0);
			await c.logDesktop(t, req, usuario.apelido, '5', `MaestriaTech Separação: VOLUMES DA COTAÇÃO DE FRETE DO PEDIDO ${pedido}: ${vol.volumes.length} VOLUME(S), PESO TOTAL ${c.formatarQtde(peso, 2)} KG`);
			const quando = new Date();
			observacaoVolumes = textoVolumes(usuario.apelido, quando, vol.volumes, empresa.unidade_dimensao);
			await movimento.anotarObservacao(t, pedido, usuario.codigo, observacaoVolumes, quando, 600);
		}
		if (encerrar) {
			const faltam = itens.filter((i) => falta(i, i.sep_final) > c.EPSILON).map((i) => `item ${i.s} falta ${c.formatarQtde(falta(i, i.sep_final), empresa.casas_qtde)}`).join(', ');
			await c.logDesktop(t, req, usuario.apelido, '5', `MaestriaTech Separação: SEPARAÇÃO ENCERRADA SEM SEPARAR TODOS OS PRODUTOS (580.02${autorizador && autorizador.codigo !== usuario.codigo ? `, autorizado por ${autorizador.apelido}` : ''}) - PEDIDO ${pedido}: ${faltam}`);
		}
		await c.logDesktop(t, req, usuario.apelido, '2', `SEPARAÇÃO DO CONTRATO/DEVOLUÇÃO/PEDIDO DE VENDA - Cód.: ${pedido} (MaestriaTech Separação)`);
		if (diferencas.length) await gravarDiferencas(t, req, tr, diferencas, true);

		const etiqueta = vol.volumes && vol.volumes.length ? await modeloEtiquetaVolumes(empresa.filial) : null;
		resposta = {
			sessao_id: id, pedido, sit_separ: sit, completa, encerrada_incompleta: encerrar, status_alterado: !!(statusTrocado && statusTrocado.mudou),
			status: mudarStatus ? empresa.status_finalizada : antes.status,
			carrinho: d.carrinho ? (terminou ? 'liberado' : 'aguardando') : null,
			volumes: vol.volumes ? vol.volumes.length : null,
			observacao_volumes: observacaoVolumes,
			etiqueta,
			diferencas_gravadas: diferencas.length,
			autorizado_por: autorizador ? autorizador.apelido : null,
		};
		const leituras = Math.max(Number(d.leituras) || 0, parseInt(corpo.leituras, 10) || 0);
		const ocorrencias = Math.max(Number(d.ocorrencias) || 0, parseInt(corpo.ocorrencias, 10) || 0);
		await c.executar(`UPDATE ${c.XLOG()}.separacao_sessao SET FIM = NOW(), RESULTADO = :res, LEITURAS = :l, OCORRENCIAS = GREATEST(OCORRENCIAS, :o), ID_GRAVACAO = :g, RESPOSTA = :r WHERE ID = :id`, {
			res: terminou ? 'I' : 'P', l: leituras, o: ocorrencias, g: idGravacao, r: JSON.stringify(resposta), id,
		}, t);
		await trava.soltar(t, id);
		await t.commit();
		depois = { sit_separ: sitTexto(sit), status: resposta.status, setor: Number(setor.codigo) || 0 };
	} catch (e) {
		await t.rollback().catch(() => {});
		// Às cegas: as diferenças vistas também ficam na auditoria (o conferente voltou a ler)
		if (diferencasRecusadas && trCega) await gravarDiferencas(null, req, trCega, diferencasRecusadas, false).catch((x) => console.error('Conferência: não foi possível gravar as diferenças', x.message || x));
		throw e;
	}
	await auditoria.registrar(req, { tabela: 'cad_orca', entidade: 'Pedido de venda', registroId: resposta.pedido, acao: 'A', antes, depois, rotulos: ROTULOS_AUDITORIA, descricao: 'conferência no MaestriaTech Separação' });
	// Volumes conferidos sem cotação de frete: o vendedor é avisado no sino (só com a Datafrete ligada; falha não atrapalha)
	if (resposta.volumes) await require('../../logistica/datafrete/volumes').avisarAguardando(resposta.pedido);
	return resposta;
}

/** POST /conferencia/sessoes/:id/estoque — pré-conferência do estoque para a mensagem (não grava). */
async function estoque(req, sessaoId, corpo = {}) {
	await c.exigirPermissao(req, '019.35', 'separar e conferir pedidos com leitor no MaestriaTech Separação');
	const id = c.inteiro(sessaoId);
	await sessaoDoUsuario(req, id);
	const tr = await trava.daSessao(id);
	if (!tr) throw new c.ErroConferencia(409, 'trava_perdida', 'A conferência deste pedido não está mais com esta estação. Abra o pedido de novo.');
	const empresa = await ctx.empresa(tr.empresa);
	const params = await ctx.parametrosSistema();
	const { itens, problemas } = montarItens(tr.dados, corpo.itens, params.separar_acima);
	if (problemas.length) throw new c.ErroConferencia(422, 'campos_invalidos', problemas.join('; '), { problemas });
	const setor = corpo.setor !== undefined && corpo.setor !== null ? await ctx.setor(c.inteiro(corpo.setor)) : (tr.dados.setor || { codigo: 0, nome: '' });
	const sem = await itensSemEstoque(itens, Number(setor.codigo) || 0);
	const pode = empresa.estoque_zerado || await c.temPermissao(req, '019.20');
	return { sem_estoque: sem, pode_gravar: !sem.length || pode, precisa_confirmar: sem.length > 0 && pode, setor };
}

/** GET /conferencia/sessoes/:id/volumes — volumes já informados para o pedido (menor cotação do pedido). */
async function volumes(req, sessaoId) {
	await c.exigirPermissao(req, '019.35', 'separar e conferir pedidos com leitor no MaestriaTech Separação');
	const s = await sessaoDoUsuario(req, c.inteiro(sessaoId));
	const l = await c.consultar(`SELECT i.ITEM, i.PESO, i.LARGURA, i.ALTURA, i.COMPRIMENTO, i.CAIXA_PADRAO_ID FROM ${c.PRI()}.item_cotacao_frete_pedido i
		WHERE i.COTACAO_FRETE_PEDIDO_ID = (SELECT MIN(x.ID) FROM ${c.PRI()}.cotacao_frete_pedido x WHERE x.PEDIDO_ID = :p) ORDER BY i.ITEM`, { p: Number(s.ORCAMENTO) });
	return l.map((r) => ({ item: Number(r.ITEM), peso: c.arred(r.PESO, 2), largura: c.arred(r.LARGURA, 2), altura: c.arred(r.ALTURA, 2), comprimento: c.arred(r.COMPRIMENTO, 2), caixa_padrao_id: r.CAIXA_PADRAO_ID ? Number(r.CAIXA_PADRAO_ID) : null }));
}

module.exports = { gravar, estoque, volumes, calcularSitSepar, separacaoCompleta, montarItens, montarVolumes, diferencasCegas, textoVolumes, modeloEtiquetaVolumes, estoqueDoItem };
