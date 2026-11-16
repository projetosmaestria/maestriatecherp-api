const b = require('../baixa/banco');
const c = require('./comum');
const cal = require('./calendario');

/*
 * Compras no cartão corporativo. Cada parcela é um título comum do contas a pagar (ct_pagar): fornecedor = a loja (sem
 * loja, o emissor), plano/centro/projeto da compra, vencimento = o da fatura da parcela, tipo de pagamento = o ligado ao
 * cartão. A parcela 1 cai na fatura da data da compra (pelo dia de fechamento) e as seguintes nos meses seguintes; se a
 * fatura daquela competência já estiver fechada, a parcela vai para a próxima aberta. Os títulos ficam em aberto até o
 * fechamento da fatura (não nascem agrupados) e entram na alçada como qualquer título.
 *
 * Limite: a compra mostra o disponível; passar dele só avisa ou bloqueia (409) conforme o cartão (LIMITE_ACAO).
 * Alterar valor, data, parcelas ou cartão refaz as parcelas — só enquanto todas estão em faturas abertas e em aberto.
 * Excluir: só com todas as parcelas em faturas abertas; compra vinda de nota (títulos do faturamento) não é excluída
 * aqui. Estorno de compra de fatura já fechada: lance um estorno/crédito na fatura aberta.
 *
 * Captura (decisão 6): títulos novos do ct_pagar com o tipo de pagamento ligado a um cartão (nota de entrada pela web
 * ou pelo desktop, ou lançamento manual no contas a pagar) entram como compras do cartão na fatura certa — pela data da
 * nota (ou do lançamento) e pelo dia de fechamento —, sem duplicar (TITULO_ID é único nos itens).
 */

const ROTULOS = {
	cartao: 'Cartão', portador: 'Portador', data: 'Data da compra', fornecedor: 'Loja', descricao: 'Descrição', documento: 'Documento',
	valor: 'Valor', parcelas: 'Parcelas', plano: 'Plano financeiro', centro: 'Centro de custo', projeto: 'Projeto', observacao: 'Observação',
};
const MAX_PARCELAS = 24;
const n = c.n;
const texto = (v) => String(v ?? '').trim();

function normalizar(corpo = {}) {
	return {
		cartao: parseInt(corpo.cartao, 10) || 0, portador: parseInt(corpo.portador, 10) || 0, data: b.dataValida(corpo.data) || '',
		fornecedor: parseInt(corpo.fornecedor, 10) || 0, descricao: texto(corpo.descricao), documento: texto(corpo.documento),
		valor: c.r2(String(corpo.valor ?? '').replace(',', '.')), parcelas: parseInt(corpo.parcelas, 10) || 1,
		plano: parseInt(corpo.plano, 10) || 0, centro: parseInt(corpo.centro, 10) || 0, projeto: parseInt(corpo.projeto, 10) || 0,
		observacao: texto(corpo.observacao), confirmar_limite: corpo.confirmar_limite === true || corpo.confirmar_limite === 'S',
	};
}

function problemas(d) {
	const erros = [];
	if (!(d.cartao > 0)) erros.push('Escolha o cartão.');
	if (!d.data) erros.push('Informe a data da compra.');
	if (!d.descricao) erros.push('Descreva a compra (o que foi comprado).');
	else if (d.descricao.length > 120) erros.push('A descrição pode ter até 120 caracteres.');
	if (d.documento.length > 20) erros.push('O documento pode ter até 20 caracteres.');
	if (!(d.valor > 0)) erros.push('Informe o valor da compra (maior que zero). Estorno é lançado na fatura, como crédito.');
	if (!(d.parcelas >= 1 && d.parcelas <= MAX_PARCELAS)) erros.push(`O número de parcelas vai de 1 a ${MAX_PARCELAS}.`);
	if (d.valor > 0 && d.parcelas > 1 && c.r2(d.valor / d.parcelas) < 0.01) erros.push('O valor da parcela fica menor que R$ 0,01.');
	if (!(d.plano > 0)) erros.push('Escolha o plano financeiro da compra.');
	if (d.observacao.length > 255) erros.push('A observação pode ter até 255 caracteres.');
	return erros;
}

async function problemasDoBanco(t, d, cartao) {
	const erros = [];
	if (!cartao) return ['O cartão escolhido não existe.'];
	if (cartao.ativo === 'N') erros.push(`O cartão ${cartao.descricao} está inativo.`);
	if (d.data && d.data < cartao.data_inicio) erros.push(`A data da compra é anterior ao início do controle do cartão (${b.dataBr(cartao.data_inicio)}).`);
	if (d.fornecedor > 0 && !(await c.existe(t, `SELECT CODIGO FROM ${b.PUB()}.cad_forn WHERE CODIGO = :x`, { x: d.fornecedor }))) erros.push(`A loja (fornecedor) ${d.fornecedor} não existe.`);
	if (d.plano > 0 && !(await c.existe(t, `SELECT CODIGO FROM ${b.PRI()}.plano_financeiro WHERE CODIGO = :x AND TIPO = 'O'`, { x: d.plano }))) erros.push(`O plano financeiro ${d.plano} não existe ou não é uma conta de lançamento.`);
	if (d.centro > 0 && !(await c.existe(t, `SELECT CODIGO FROM ${b.PRI()}.centro_custo WHERE CODIGO = :x`, { x: d.centro }))) erros.push(`O centro de custo ${d.centro} não existe.`);
	if (d.projeto > 0 && !(await c.existe(t, `SELECT ID_PROJETO FROM ${b.PUB()}.projeto WHERE ID_PROJETO = :x`, { x: d.projeto }))) erros.push(`O projeto ${d.projeto} não existe.`);
	if (d.portador > 0) {
		const p = await c.lerPortador(t, cartao.id, d.portador);
		if (!p) erros.push('O portador escolhido não é deste cartão.');
		else if (p.ativo === 'N') erros.push(`O portador ${p.nome} está inativo neste cartão.`);
	}
	return erros;
}

/**
 * Simulação (sem gravar): parcelas com a fatura de cada uma e o limite. `excetoCompra` tira a própria compra do usado
 * (alteração). Devolve { parcelas, limite, acima, aviso }.
 */
async function simular(t, cartao, d, { excetoCompra = 0 } = {}) {
	const parcelas = cal.parcelasDaCompra(cartao, d);
	for (const p of parcelas) {
		const [f] = await b.consultar(`SELECT SITUACAO AS s FROM ${c.T.fatura()} WHERE CARTAO_ID = :c AND COMPETENCIA = :comp`, { c: cartao.id, comp: p.competencia }, t);
		p.fatura_fechada = !!f && f.s === 'F';
	}
	const portador = d.portador > 0 ? await c.lerPortador(t, cartao.id, d.portador) : null;
	const lim = await c.limite(t, cartao, { portador, excetoCompra });
	const avisos = [];
	if (cartao.limite > 0 && d.valor > lim.disponivel + 0.004) avisos.push(`A compra (R$ ${b.moeda(d.valor)}) passa do limite disponível do cartão (R$ ${b.moeda(lim.disponivel)}).`);
	if (lim.portador && d.valor > lim.portador.disponivel + 0.004) avisos.push(`A compra passa do limite disponível do portador ${portador.nome} (R$ ${b.moeda(lim.portador.disponivel)}).`);
	if (parcelas.some((p) => p.fatura_fechada)) avisos.push('A fatura de alguma parcela já está fechada: a parcela entra na próxima fatura aberta.');
	return { parcelas, limite: lim, acima: avisos.length > 0 && avisos.some((a) => /limite/.test(a)), avisos, bloqueia: cartao.limite_acao === 'B' };
}

const historicoParcela = (cartao, d, p, compraId) => `Cartao corporativo ${cartao.descricao}${cartao.final ? ` final ${cartao.final}` : ''} - compra ${compraId} - ${d.descricao}${p.parcelas > 1 ? ` - parcela ${p.parcela}/${p.parcelas}` : ''}`;
const documentoParcela = (compraId, p) => `CC${compraId}${p.parcelas > 1 ? `-${p.parcela}/${p.parcelas}` : ''}`;

/** Cartão com aprovação pela fatura: os títulos dos itens saem da fila da alçada (o gatilho de ct_pagar os pôs lá). */
async function retirarDaAlcada(t, cartao, titulos) {
	if (cartao.aprovacao_alcada !== 'F') return 0;
	return require('../alcada/motor').retirarPeloCartao(titulos, t);
}

/** Gera os títulos e os itens das parcelas de uma compra (dentro da transação). */
async function gerarParcelas(t, cartao, d, compraId, { usuario = 0, origem = 'M' } = {}) {
	const parcelas = cal.parcelasDaCompra(cartao, d);
	const gerados = [];
	for (const p of parcelas) {
		const { fatura, deslocada } = await c.faturaAberta(t, cartao, p.competencia);
		const titulo = await c.inserirTitulo(t, {
			filial: cartao.filial, fornecedor: d.fornecedor || cartao.emissor, valor: p.valor, vencimento: fatura.vencimento,
			documento: documentoParcela(compraId, p), historico: historicoParcela(cartao, d, p, compraId), plano: d.plano, centro: d.centro,
			projeto: d.projeto, tipoPagamento: cartao.tipo_pagamento, competencia: cal.competenciaTitulo(d.data), parcela: p.parcela,
		});
		const item = await b.inserir(`INSERT INTO ${c.T.item()} (FATURA_ID, COMPRA_ID, TITULO_ID, TIPO, PARCELA, PARCELAS, DATA, DESCRICAO, VALOR, PORTADOR_ID,
				PLANO_ID, CENTRO_CUSTO_ID, ORIGEM, USUARIO_ID, CRIADO_EM)
			VALUES (:fatura, :compra, :titulo, :tipo, :parcela, :parcelas, :data, :descricao, :valor, :portador, :plano, :centro, :origem, :usuario, :agora)`, {
			fatura: fatura.id, compra: compraId, titulo, tipo: p.parcelas > 1 ? 'parcela' : 'compra', parcela: p.parcela, parcelas: p.parcelas, data: d.data,
			descricao: d.descricao.slice(0, 120), valor: p.valor, portador: d.portador || null, plano: d.plano || null, centro: d.centro || null, origem,
			usuario: n(usuario) || null, agora: c.agoraTexto(),
		}, t);
		gerados.push({ ...p, item, titulo, fatura: fatura.id, competencia: fatura.competencia, vencimento: fatura.vencimento, deslocada });
	}
	await retirarDaAlcada(t, cartao, gerados.map((g) => g.titulo));
	return gerados;
}

/** Compra com as parcelas (itens, faturas e títulos), os comprovantes e o cartão. */
async function detalhe(t, id) {
	const [compra] = await b.consultar(`SELECT x.ID AS id, x.CARTAO_ID AS cartao, x.PORTADOR_ID AS portador, DATE_FORMAT(x.DATA_COMPRA, '%Y-%m-%d') AS data,
			x.FORNECEDOR_ID AS fornecedor, x.DESCRICAO AS descricao, x.DOCUMENTO AS documento, x.VALOR AS valor, x.PARCELAS AS parcelas,
			x.PLANO_ID AS plano, x.CENTRO_CUSTO_ID AS centro, x.PROJETO_ID AS projeto, x.ORIGEM AS origem, x.CHAVE_MVTO AS nota,
			x.OBSERVACAO AS observacao, x.USUARIO_ID AS usuario, DATE_FORMAT(x.CRIADO_EM, '%Y-%m-%d %H:%i') AS criado_em, cc.FILIAL AS filial,
			(SELECT COALESCE(NULLIF(TRIM(lo.NOME_FANTASIA), ''), TRIM(lo.RAZAO_SOCIAL)) FROM ${b.PUB()}.cad_forn lo WHERE lo.CODIGO = x.FORNECEDOR_ID) AS loja_nome,
			(SELECT COALESCE(NULLIF(TRIM(v.NOME), ''), TRIM(v.APELIDO)) FROM ${c.T.portador()} po JOIN ${b.PUB()}.cad_vend v ON v.CODIGO = po.COLABORADOR_ID WHERE po.ID = x.PORTADOR_ID) AS portador_nome,
			(SELECT po.COLABORADOR_ID FROM ${c.T.portador()} po WHERE po.ID = x.PORTADOR_ID) AS portador_colaborador,
			(SELECT TRIM(SUBSTRING_INDEX(pf.NOME, '\\r', 1)) FROM ${b.PRI()}.plano_financeiro pf WHERE pf.CODIGO = x.PLANO_ID) AS plano_nome,
			(SELECT TRIM(ccu.NOME) FROM ${b.PRI()}.centro_custo ccu WHERE ccu.CODIGO = x.CENTRO_CUSTO_ID) AS centro_nome
		FROM ${c.T.compra()} x JOIN ${c.T.cartao()} cc ON cc.ID = x.CARTAO_ID WHERE x.ID = :id`, { id: n(id) }, t);
	if (!compra) return null;
	const parcelas = await b.consultar(`SELECT i.ID AS item, i.PARCELA AS parcela, i.PARCELAS AS parcelas, i.VALOR AS valor, i.TITULO_ID AS titulo, f.ID AS fatura,
			f.COMPETENCIA AS competencia, DATE_FORMAT(f.DATA_VENCIMENTO, '%Y-%m-%d') AS vencimento, f.SITUACAO AS situacao_fatura,
			IFNULL(p.VALOR_PAGO, 0) AS valor_pago, IFNULL(p.AGRUP_DESTINO, 0) AS agrupado
		FROM ${c.T.item()} i JOIN ${c.T.fatura()} f ON f.ID = i.FATURA_ID LEFT JOIN ${c.T.pagar()} p ON p.CODIGO = i.TITULO_ID
		WHERE i.COMPRA_ID = :id AND i.TIPO IN ('compra', 'parcela') ORDER BY i.PARCELA`, { id: n(id) }, t);
	const anexos = await b.consultar(`SELECT ID AS id, NOME AS nome, MIME AS mime, TAMANHO AS tamanho, DATE_FORMAT(CRIADO_EM, '%Y-%m-%d %H:%i') AS criado_em
		FROM ${c.T.anexo()} WHERE COMPRA_ID = :id ORDER BY ID`, { id: n(id) }, t);
	return {
		...compra, valor: c.r2(compra.valor), projeto: compra.projeto || 0, anexos, qtd_parcelas: n(compra.parcelas),
		parcelas: parcelas.map((p) => ({ ...p, valor: c.r2(p.valor), aberta: p.situacao_fatura === 'A' && !(n(p.valor_pago) > 0) && !(n(p.agrupado) > 0) })),
	};
}

/** Lança a compra. Devolve { id, depois, avisos, limite }. */
async function lancar(corpo, { usuario = 0, podeTodos = true, portadoresDoUsuario = [] } = {}) {
	const d = normalizar(corpo);
	const erros = problemas(d);
	return b.emTransacao(null, async (t) => {
		const cartao = d.cartao > 0 ? await c.lerCartao(t, d.cartao, { travar: true }) : null;
		if (!erros.length) erros.push(...(await problemasDoBanco(t, d, cartao)));
		if (!podeTodos && !portadoresDoUsuario.includes(d.portador)) erros.push('Escolha você mesmo como portador (lançar compra de outro portador exige a função "Ver compras de todos os portadores", 1035.10).');
		if (erros.length) throw new c.ErroCartao(422, erros.join(' '), erros);
		const sim = await simular(t, cartao, d);
		if (sim.acima && sim.bloqueia) throw new c.ErroCartao(409, `${sim.avisos.filter((a) => /limite/.test(a)).join(' ')} Este cartão bloqueia compra acima do limite.`, sim.avisos);
		const agora = c.agoraTexto();
		const id = await b.inserir(`INSERT INTO ${c.T.compra()} (CARTAO_ID, PORTADOR_ID, DATA_COMPRA, FORNECEDOR_ID, DESCRICAO, DOCUMENTO, VALOR, PARCELAS, PLANO_ID,
				CENTRO_CUSTO_ID, PROJETO_ID, ORIGEM, OBSERVACAO, USUARIO_ID, CRIADO_EM, ATUALIZADO_EM)
			VALUES (:cartao, :portador, :data, :fornecedor, :descricao, :documento, :valor, :parcelas, :plano, :centro, :projeto, :origem, :observacao, :usuario, :agora, :agora)`, {
			cartao: cartao.id, portador: d.portador || null, data: d.data, fornecedor: d.fornecedor || cartao.emissor, descricao: d.descricao, documento: d.documento,
			valor: d.valor, parcelas: d.parcelas, plano: d.plano || null, centro: d.centro || null, projeto: d.projeto || null, origem: corpo.origem === 'A' ? 'A' : 'M',
			observacao: d.observacao, usuario: n(usuario) || null, agora,
		}, t);
		const gerados = await gerarParcelas(t, cartao, { ...d, fornecedor: d.fornecedor || cartao.emissor }, id, { usuario, origem: corpo.origem === 'A' ? 'A' : 'M' });
		return { id, depois: await detalhe(t, id), avisos: sim.avisos, limite: sim.limite, parcelas: gerados };
	});
}

const MUDA_PARCELAS = ['cartao', 'data', 'valor', 'parcelas'];

/** Altera a compra. Devolve { antes, depois, refeitas }. */
async function alterar(id, corpo, { podeTodos = true, portadoresDoUsuario = [], usuario = 0 } = {}) {
	const d = normalizar(corpo);
	const erros = problemas(d);
	return b.emTransacao(null, async (t) => {
		const antes = await detalhe(t, id);
		if (!antes) throw new c.ErroCartao(404, 'Compra não encontrada.');
		if (!podeTodos && !portadoresDoUsuario.includes(n(antes.portador))) throw new c.ErroCartao(404, 'Compra não encontrada.');
		const cartao = await c.lerCartao(t, d.cartao, { travar: true });
		if (!erros.length) erros.push(...(await problemasDoBanco(t, d, cartao)));
		if (!podeTodos && !portadoresDoUsuario.includes(d.portador)) erros.push('Sem a função 1035.10 o portador da compra é você mesmo.');
		if (antes.origem === 'N' && (d.valor !== c.r2(antes.valor) || d.parcelas !== n(antes.qtd_parcelas) || d.data !== antes.data || d.cartao !== n(antes.cartao))) {
			erros.push('Compra vinda de nota de entrada: valor, data, parcelas e cartão vêm da nota (altere a nota). Aqui mudam portador, descrição, plano, centro e projeto.');
		}
		if (erros.length) throw new c.ErroCartao(422, erros.join(' '), erros);
		const atual = { cartao: n(antes.cartao), data: antes.data, valor: c.r2(antes.valor), parcelas: n(antes.qtd_parcelas) };
		const refazer = MUDA_PARCELAS.some((k) => String(d[k]) !== String(atual[k]));
		const travadas = antes.parcelas.filter((p) => !p.aberta);
		if (refazer && travadas.length) {
			throw new c.ErroCartao(409, 'Valor, data, parcelas e cartão só mudam com todas as parcelas em faturas abertas e em aberto. Para corrigir uma compra de fatura fechada, lance um estorno/crédito na fatura aberta.',
				travadas.map((p) => `Parcela ${p.parcela}: fatura ${c.competenciaBr(p.competencia)} ${p.situacao_fatura === 'F' ? 'fechada' : 'paga'}`));
		}
		let refeitas = null;
		if (refazer) {
			const sim = await simular(t, cartao, d, { excetoCompra: n(id) });
			if (sim.acima && sim.bloqueia) throw new c.ErroCartao(409, `${sim.avisos.filter((a) => /limite/.test(a)).join(' ')} Este cartão bloqueia compra acima do limite.`, sim.avisos);
			const presos = await c.titulosPresos(t, antes.parcelas.map((p) => p.titulo));
			if (presos.length) throw new c.ErroCartao(409, 'Parcela da compra mexida no contas a pagar: refaça pela fatura.', presos.map((p) => `Título ${p.titulo}: ${p.motivo}`));
			await b.executar(`DELETE FROM ${c.T.item()} WHERE COMPRA_ID = :id AND TIPO IN ('compra', 'parcela')`, { id: n(id) }, t);
			await c.excluirTitulos(t, antes.parcelas.map((p) => p.titulo));
		}
		await b.executar(`UPDATE ${c.T.compra()} SET CARTAO_ID = :cartao, PORTADOR_ID = :portador, DATA_COMPRA = :data, FORNECEDOR_ID = :fornecedor, DESCRICAO = :descricao,
				DOCUMENTO = :documento, VALOR = :valor, PARCELAS = :parcelas, PLANO_ID = :plano, CENTRO_CUSTO_ID = :centro, PROJETO_ID = :projeto, OBSERVACAO = :observacao,
				ATUALIZADO_EM = :agora WHERE ID = :id`, {
			cartao: cartao.id, portador: d.portador || null, data: d.data, fornecedor: d.fornecedor || cartao.emissor, descricao: d.descricao, documento: d.documento,
			valor: d.valor, parcelas: d.parcelas, plano: d.plano || null, centro: d.centro || null, projeto: d.projeto || null, observacao: d.observacao,
			agora: c.agoraTexto(), id: n(id),
		}, t);
		if (refazer) {
			refeitas = await gerarParcelas(t, cartao, { ...d, fornecedor: d.fornecedor || cartao.emissor }, n(id), { usuario, origem: antes.origem === 'A' ? 'A' : 'M' });
			await c.limparFaturasVazias(t, n(antes.cartao));
		} else {
			// Mesmos títulos: portador, descrição e classificação (título já agrupado/pago fica como está)
			await b.executar(`UPDATE ${c.T.item()} SET PORTADOR_ID = :portador, DESCRICAO = :descricao, PLANO_ID = :plano, CENTRO_CUSTO_ID = :centro
				WHERE COMPRA_ID = :id AND TIPO IN ('compra', 'parcela')`, { portador: d.portador || null, descricao: d.descricao.slice(0, 120), plano: d.plano || null, centro: d.centro || null, id: n(id) }, t);
			const abertos = antes.parcelas.filter((p) => p.aberta).map((p) => p.titulo).filter((x) => n(x) > 0);
			if (abertos.length) {
				await b.executar(`UPDATE ${c.T.pagar()} SET CENTRO_CUSTO = :plano, DEPART = :centro, ID_PROJETO = :projeto, FORNECEDOR = :fornecedor
					WHERE CODIGO IN (:lista) AND IFNULL(VALOR_PAGO, 0) = 0 AND IFNULL(AGRUP_DESTINO, 0) = 0`, {
					plano: d.plano, centro: d.centro, projeto: d.projeto || null, fornecedor: d.fornecedor || cartao.emissor, lista: abertos,
				}, t);
			}
		}
		return { antes, depois: await detalhe(t, id), refeitas };
	});
}

/** Exclui compras, tudo ou nada (409 com o motivo de cada uma). Devolve as excluídas (para o log). */
async function excluir(ids, { podeTodos = true, portadoresDoUsuario = [], visivel = async () => true } = {}) {
	const lista = [...new Set(ids.map(Number).filter((x) => x > 0))];
	if (!lista.length) throw new c.ErroCartao(422, 'Escolha ao menos uma compra.');
	return b.emTransacao(null, async (t) => {
		const compras = [];
		for (const id of lista) {
			const x = await detalhe(t, id);
			if (!x || !(await visivel(x)) || (!podeTodos && !portadoresDoUsuario.includes(n(x.portador)))) throw new c.ErroCartao(404, `Compra ${id} não encontrada.`);
			compras.push(x);
		}
		const impedem = [];
		for (const x of compras) {
			if (x.origem === 'N') { impedem.push(`Compra ${x.id} (${x.descricao}): veio da nota de entrada; exclua ou cancele a nota.`); continue; }
			const travadas = x.parcelas.filter((p) => !p.aberta);
			if (travadas.length) impedem.push(`Compra ${x.id} (${x.descricao}): parcela em fatura fechada ou paga (${travadas.map((p) => c.competenciaBr(p.competencia)).join(', ')}); lance um estorno na fatura aberta.`);
			const presos = await c.titulosPresos(t, x.parcelas.map((p) => p.titulo));
			presos.forEach((p) => impedem.push(`Compra ${x.id}: título ${p.titulo} ${p.motivo}.`));
		}
		if (impedem.length) throw new c.ErroCartao(409, 'Nenhuma compra foi excluída: há compra que não pode sair.', impedem);
		for (const x of compras) {
			await b.executar(`DELETE FROM ${c.T.item()} WHERE COMPRA_ID = :id`, { id: x.id }, t);
			await c.excluirTitulos(t, x.parcelas.map((p) => p.titulo));
			await b.executar(`UPDATE ${c.T.linha()} SET ITEM_ID = NULL, SITUACAO = 'P' WHERE ITEM_ID IN (:itens)`, { itens: x.parcelas.map((p) => p.item).concat([0]) }, t);
			await b.executar(`DELETE FROM ${c.T.anexo()} WHERE COMPRA_ID = :id`, { id: x.id }, t);
			await b.executar(`DELETE FROM ${c.T.compra()} WHERE ID = :id`, { id: x.id }, t);
		}
		for (const cartao of new Set(compras.map((x) => n(x.cartao)))) await c.limparFaturasVazias(t, cartao);
		return compras;
	});
}

// ---------- comprovantes (prestação de contas) ----------

const TAMANHO_MAX = 5 * 1024 * 1024;
const TIPOS_ACEITOS = /^(application\/pdf|image\/(jpeg|png|webp|heic))$/;

function mimeDoArquivo(buf) {
	if (buf.slice(0, 4).toString() === '%PDF') return 'application/pdf';
	if (buf[0] === 0xff && buf[1] === 0xd8) return 'image/jpeg';
	if (buf.slice(1, 4).toString() === 'PNG') return 'image/png';
	if (buf.slice(0, 4).toString() === 'RIFF' && buf.slice(8, 12).toString() === 'WEBP') return 'image/webp';
	if (buf.slice(4, 12).toString().includes('ftyphei')) return 'image/heic';
	return 'application/octet-stream';
}

/** Anexa um comprovante (conteúdo em base64). Devolve { id, nome, mime, tamanho }. */
async function anexar(compraId, { nome, conteudo }, { usuario = 0 } = {}) {
	const base = String(conteudo || '').replace(/^data:[^,]*,/, '');
	const buf = Buffer.from(base, 'base64');
	const erros = [];
	if (!buf.length) erros.push('Escolha o arquivo do comprovante.');
	if (buf.length > TAMANHO_MAX) erros.push('O comprovante pode ter até 5 MB.');
	const mime = buf.length ? mimeDoArquivo(buf) : '';
	if (buf.length && !TIPOS_ACEITOS.test(mime)) erros.push('O comprovante precisa ser PDF ou imagem (JPG, PNG, WEBP ou HEIC).');
	if (erros.length) throw new c.ErroCartao(422, erros.join(' '), erros);
	const nomeLimpo = String(nome || 'comprovante').replace(/[\\/:*?"<>|]+/g, '_').slice(0, 120);
	const id = await b.inserir(`INSERT INTO ${c.T.anexo()} (COMPRA_ID, NOME, MIME, TAMANHO, ARQUIVO, USUARIO_ID, CRIADO_EM) VALUES (:compra, :nome, :mime, :tamanho, :arquivo, :usuario, :agora)`,
		{ compra: n(compraId), nome: nomeLimpo, mime, tamanho: buf.length, arquivo: buf, usuario: n(usuario) || null, agora: c.agoraTexto() });
	return { id, nome: nomeLimpo, mime, tamanho: buf.length };
}

async function lerAnexo(compraId, anexoId) {
	const [a] = await b.consultar(`SELECT ID AS id, NOME AS nome, MIME AS mime, ARQUIVO AS arquivo FROM ${c.T.anexo()} WHERE ID = :a AND COMPRA_ID = :c`, { a: n(anexoId), c: n(compraId) });
	return a || null;
}

async function removerAnexo(compraId, anexoId) {
	const a = await lerAnexo(compraId, anexoId);
	if (!a) throw new c.ErroCartao(404, 'Comprovante não encontrado.');
	await b.executar(`DELETE FROM ${c.T.anexo()} WHERE ID = :a`, { a: n(anexoId) });
	return { id: a.id, nome: a.nome };
}

// ---------- captura dos títulos com o tipo de pagamento do cartão ----------

/**
 * Títulos novos (em aberto, fora de agrupamento, sem provisão, lançados a partir do início do controle) da empresa do
 * cartão com o tipo de pagamento ligado a ele e que ainda não são item de fatura. Agrupa por nota (CHAVE_MVTO) e cria a
 * compra (origem N) com as parcelas na fatura certa: a 1ª na fatura da data da nota (emissão, entrada ou lançamento) e
 * as seguintes nos meses seguintes; o vencimento do título passa a ser o da fatura. Idempotente. Devolve as compras criadas.
 */
async function capturar({ cartao: soCartao = 0, transaction = null } = {}) {
	const candidatos = await b.consultar(`SELECT p.CODIGO AS titulo, p.FORNECEDOR AS fornecedor, p.VALOR AS valor, IFNULL(p.CHAVE_MVTO, 0) AS nota, IFNULL(p.PARCELA, 0) AS parcela,
			DATE_FORMAT(p.VENCIMENTO, '%Y-%m-%d') AS vencimento, DATE_FORMAT(p.DATA_LANCAMENTO, '%Y-%m-%d') AS lancamento, p.CENTRO_CUSTO AS plano, p.DEPART AS centro,
			IFNULL(p.ID_PROJETO, 0) AS projeto, TRIM(p.DOCUMENTO) AS documento, cc.ID AS cartao,
			DATE_FORMAT(COALESCE(NULLIF(nf.DATA_EMISSAO, '0000-00-00'), NULLIF(nf.DATA_SAIDA_ENTRADA, '0000-00-00')), '%Y-%m-%d') AS data_nota, nf.NUMERO_NF AS numero_nf
		FROM ${c.T.pagar()} p
		JOIN ${c.T.cartao()} cc ON cc.TIPO_PAGAMENTO_ID = p.TIPO_PAGAMENTO AND cc.FILIAL = p.FILIAL AND cc.ATIVO = 'S'
		LEFT JOIN ${c.T.item()} i ON i.TITULO_ID = p.CODIGO
		LEFT JOIN ${b.PRI()}.cad_nf nf ON nf.CODIGO = p.CHAVE_MVTO AND p.CHAVE_MVTO > 0
		WHERE i.ID IS NULL AND p.TIPO_PAGAMENTO > 0 AND IFNULL(p.VALOR_PAGO, 0) = 0 AND (p.DATA_PGTO IS NULL OR p.DATA_PGTO <= '1900-01-01')
		  AND IFNULL(p.AGRUP_DESTINO, 0) = 0 AND IFNULL(p.AGRUP_ORIGEM, 0) = 0 AND p.PROVISAO <> 'S' AND p.VALOR > 0
		  AND p.DATA_LANCAMENTO >= cc.DATA_INICIO ${n(soCartao) > 0 ? 'AND cc.ID = :soCartao' : ''}
		ORDER BY cc.ID, p.CHAVE_MVTO, p.PARCELA, p.VENCIMENTO, p.CODIGO LIMIT 500`, { soCartao: n(soCartao) }, transaction);
	if (!candidatos.length) return [];
	const grupos = new Map();
	for (const x of candidatos) {
		const chave = `${x.cartao}|${n(x.nota) > 0 ? `N${x.nota}` : `T${x.titulo}`}`;
		if (!grupos.has(chave)) grupos.set(chave, []);
		grupos.get(chave).push(x);
	}
	const criadas = [];
	for (const titulos of grupos.values()) {
		const feito = await b.emTransacao(transaction, async (t) => {
			const cartao = await c.lerCartao(t, titulos[0].cartao, { travar: true });
			// Relê travado: ninguém capturou no meio
			const livres = await b.consultar(`SELECT p.CODIGO AS titulo FROM ${c.T.pagar()} p LEFT JOIN ${c.T.item()} i ON i.TITULO_ID = p.CODIGO
				WHERE p.CODIGO IN (:lista) AND i.ID IS NULL AND IFNULL(p.VALOR_PAGO, 0) = 0 AND IFNULL(p.AGRUP_DESTINO, 0) = 0 FOR UPDATE`, { lista: titulos.map((x) => x.titulo) }, t);
			const ok = new Set(livres.map((l) => n(l.titulo)));
			const lista = titulos.filter((x) => ok.has(n(x.titulo)));
			if (!lista.length || !cartao) return null;
			const x0 = lista[0];
			const data = b.dataValida(x0.data_nota) || b.dataValida(x0.lancamento) || b.agora().data;
			const total = c.r2(lista.reduce((s, x) => s + Number(x.valor), 0));
			const descricao = n(x0.nota) > 0 ? `Nota de entrada ${x0.numero_nf || x0.nota}` : `Título ${x0.titulo}${x0.documento ? ` - ${x0.documento}` : ''}`;
			const compra = await b.inserir(`INSERT INTO ${c.T.compra()} (CARTAO_ID, PORTADOR_ID, DATA_COMPRA, FORNECEDOR_ID, DESCRICAO, DOCUMENTO, VALOR, PARCELAS, PLANO_ID,
					CENTRO_CUSTO_ID, PROJETO_ID, ORIGEM, CHAVE_MVTO, OBSERVACAO, CRIADO_EM, ATUALIZADO_EM)
				VALUES (:cartao, NULL, :data, :fornecedor, :descricao, :documento, :valor, :parcelas, :plano, :centro, :projeto, 'N', :nota, '', :agora, :agora)`, {
				cartao: cartao.id, data, fornecedor: n(x0.fornecedor), descricao: descricao.slice(0, 120), documento: String(x0.documento || '').slice(0, 20), valor: total,
				parcelas: lista.length, plano: n(x0.plano) || null, centro: n(x0.centro) || null, projeto: n(x0.projeto) || null, nota: n(x0.nota) || null, agora: c.agoraTexto(),
			}, t);
			const primeira = cal.competenciaDaData(cartao, data);
			for (let i = 0; i < lista.length; i++) {
				const x = lista[i];
				const { fatura } = await c.faturaAberta(t, cartao, cal.competenciaSeguinte(primeira, i));
				if (x.vencimento !== fatura.vencimento) {
					await b.executar(`UPDATE ${c.T.pagar()} SET VENCIMENTO = :venc WHERE CODIGO = :c AND IFNULL(VALOR_PAGO, 0) = 0`, { venc: fatura.vencimento, c: n(x.titulo) }, t);
				}
				await b.inserir(`INSERT INTO ${c.T.item()} (FATURA_ID, COMPRA_ID, TITULO_ID, TIPO, PARCELA, PARCELAS, DATA, DESCRICAO, VALOR, PLANO_ID, CENTRO_CUSTO_ID, ORIGEM, CRIADO_EM)
					VALUES (:fatura, :compra, :titulo, :tipo, :parcela, :parcelas, :data, :descricao, :valor, :plano, :centro, 'N', :agora)`, {
					fatura: fatura.id, compra, titulo: n(x.titulo), tipo: lista.length > 1 ? 'parcela' : 'compra', parcela: i + 1, parcelas: lista.length, data,
					descricao: descricao.slice(0, 120), valor: c.r2(x.valor), plano: n(x.plano) || null, centro: n(x.centro) || null, agora: c.agoraTexto(),
				}, t);
			}
			await retirarDaAlcada(t, cartao, lista.map((x) => n(x.titulo)));
			return { compra, cartao: cartao.id, titulos: lista.map((x) => n(x.titulo)), valor: total, data };
		});
		if (feito) criadas.push(feito);
	}
	return criadas;
}

module.exports = { retirarDaAlcada, ROTULOS, normalizar, problemas, simular, lancar, alterar, excluir, detalhe, anexar, lerAnexo, removerAnexo, capturar, MAX_PARCELAS, historicoParcela };
