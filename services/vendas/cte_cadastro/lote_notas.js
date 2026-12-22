const b = require('../../financeiro/baixa/banco');
const impostos = require('./impostos');
const t = require('./tabelas');
const r = require('./regras');
const c = require('./consulta');
const gravacao = require('./gravacao');
const l = require('./lote');

/*
 * CT-e em lote a partir das notas de saída do SAX: a parte do banco (as regras puras ficam em lote.js).
 *   notas      notas de saída autorizadas, com o CT-e que já tenham
 *   conferir   monta os CT-e do lote e confere cada um como a gravação faria, sem numerar nem gravar
 *   gerar      grava um CT-e do lote (a tela chama um por vez), com as notas travadas: a nota que já está num CT-e que vale é recusada
 */

const PRI = () => b.PRI();
const PUB = () => b.PUB();
const n = (v) => Number(v) || 0;
const POR_VEZ = 3; // consultas simultâneas na conferência, abaixo do limite de conexões da empresa
/** CT-e que ainda vale: o cancelado e o denegado liberam a nota. */
const CTE_VALE = `COALESCE(c.CANCELADA, 'N') <> 'S' AND c.SITUACAO_CTE NOT IN ('C', 'D')`;
const DOC_NOTA = `d.TIPO_DOC NOT IN ('SUB', 'CTE', 'ANU')`;

/** Executa `fn` em cada item, poucos por vez, mantendo a ordem. */
async function emParalelo(itens, fn) {
	const saida = new Array(itens.length);
	let proximo = 0;
	await Promise.all(Array.from({ length: Math.min(POR_VEZ, itens.length) }, async () => {
		while (proximo < itens.length) { const i = proximo++; saida[i] = await fn(itens[i], i); }
	}));
	return saida;
}

/** Nota → CT-e que vale em que ela está: Map(nota → { codigo, numero }). Acha pelo código e pela chave (nota importada do XML). */
async function ctesDasNotas(notas, tr = null) {
	const codigos = [...new Set(notas.map(n).filter(Boolean))];
	if (!codigos.length) return new Map();
	const chaves = await b.consultar(`SELECT CODIGO codigo, TRIM(CHAVE_NFE) chave FROM ${PRI()}.cad_nf WHERE CODIGO IN (:codigos)`, { codigos }, tr);
	const daChave = new Map(chaves.filter((x) => x.chave).map((x) => [x.chave, n(x.codigo)]));
	const linhas = await b.consultar(`SELECT d.LIG_ID_NOTA nota, d.CHAVE_NFE chave, c.ID_CTE codigo, c.NUMERO_CTE numero FROM ${PRI()}.cte_documentos_anexos d JOIN ${PRI()}.cad_cte c ON c.ID_CTE = d.LIG_ID_CTE
		WHERE (d.LIG_ID_NOTA IN (:codigos) OR d.CHAVE_NFE IN (:chaves)) AND ${DOC_NOTA} AND ${CTE_VALE} ORDER BY c.ID_CTE`, { codigos, chaves: daChave.size ? [...daChave.keys()] : ['-'] }, tr);
	const mapa = new Map();
	for (const x of linhas) {
		const nota = codigos.includes(n(x.nota)) ? n(x.nota) : daChave.get(String(x.chave || '').trim());
		if (nota) mapa.set(nota, { codigo: n(x.codigo), numero: n(x.numero) });
	}
	return mapa;
}

/**
 * NF-e de saída autorizadas para gerar CT-e. `condicao`: a visibilidade das notas do usuário (faturamento_acoes.condicao, alias nf).
 * @returns {Promise<{ total: number, notas: object[] }>}
 */
async function notas({ condicao = '', filial = 0, de = '', ate = '', texto = '', com_cte = false, offset = 0, limit = 50 }) {
	await c.exigirEstrutura();
	const repl = { de: r.dataIso(de), ate: r.dataIso(ate), filial: n(filial), offset: Math.max(0, n(offset)), limit: Math.min(l.LIMITE_NOTAS, Math.max(1, n(limit) || 50)) };
	if (!repl.de || !repl.ate) throw new c.ErroCadastroCte(422, 'Informe o período de emissão das notas.');
	let onde = `nf.DATA_EMISSAO BETWEEN :de AND :ate AND nf.SITUACAO_NFE = 'A' AND nf.CANCELADA <> 'S' AND SUBSTRING(nf.CHAVE_NFE, 21, 2) = '55'
		AND EXISTS (SELECT 1 FROM ${PRI()}.transacoes tn WHERE tn.CODIGO = nf.TRANSACAO AND tn.FILIAL = nf.FILIAL AND tn.ENT_SAI = 'S')${condicao}`;
	if (repl.filial) onde += ' AND nf.FILIAL = :filial';
	r.texto(texto, 100).split(' ').filter(Boolean).slice(0, 6).forEach((palavra, i) => {
		repl[`p${i}`] = `%${palavra.replace(/[\\%_]/g, '\\$&')}%`;
		onde += ` AND (nf.NUMERO_NF LIKE :p${i} OR cl.NOME LIKE :p${i} OR cl.APELIDO LIKE :p${i} OR cl.CIDADE LIKE :p${i} OR fo.RAZAO_SOCIAL LIKE :p${i} OR fo.NOME_FANTASIA LIKE :p${i} OR fo.CIDADE LIKE :p${i})`;
	});
	// Tabelas derivadas, lidas uma vez: cte_documentos_anexos não tem índice pela nota nem pela chave
	const usadas = (coluna, filtro) => `SELECT d.${coluna} ref, MAX(c.NUMERO_CTE) numero FROM ${PRI()}.cte_documentos_anexos d JOIN ${PRI()}.cad_cte c ON c.ID_CTE = d.LIG_ID_CTE
		WHERE ${filtro} AND ${DOC_NOTA} AND ${CTE_VALE} GROUP BY d.${coluna}`;
	const de_ = `FROM ${PRI()}.cad_nf nf LEFT JOIN ${PUB()}.cad_clie cl ON nf.CLI_FOR <> 'F' AND cl.CODIGO = nf.CODIGO_CLI_FOR LEFT JOIN ${PUB()}.cad_forn fo ON nf.CLI_FOR = 'F' AND fo.CODIGO = nf.CODIGO_CLI_FOR
		LEFT JOIN (${usadas('LIG_ID_NOTA', 'd.LIG_ID_NOTA > 0')}) un ON un.ref = nf.CODIGO
		LEFT JOIN (${usadas('CHAVE_NFE', "d.LIG_ID_NOTA = 0 AND d.CHAVE_NFE <> ''")}) uc ON uc.ref = nf.CHAVE_NFE
		WHERE ${onde}${com_cte ? '' : ' AND un.ref IS NULL AND uc.ref IS NULL'}`;
	const [[q], linhas] = await Promise.all([
		b.consultar(`SELECT COUNT(*) total ${de_}`, repl),
		b.consultar(`SELECT nf.CODIGO codigo, nf.NUMERO_NF numero, nf.FILIAL filial, DATE_FORMAT(nf.DATA_EMISSAO, '%Y-%m-%d') emissao, nf.TOTAL_NF total, nf.FRETE frete,
			TRIM(COALESCE(NULLIF(TRIM(cl.NOME), ''), NULLIF(TRIM(cl.APELIDO), ''), NULLIF(TRIM(fo.RAZAO_SOCIAL), ''), fo.NOME_FANTASIA, '')) destinatario,
			TRIM(COALESCE(cl.CIDADE, fo.CIDADE, '')) cidade, TRIM(COALESCE(cl.ESTADO, fo.ESTADO, '')) uf, COALESCE(un.numero, uc.numero) cte ${de_}
			ORDER BY nf.DATA_EMISSAO DESC, nf.CODIGO DESC LIMIT :offset, :limit`, repl),
	]);
	return {
		total: n(q.total),
		notas: linhas.map((x) => ({
			codigo: n(x.codigo), numero: n(x.numero), filial: n(x.filial), emissao: x.emissao, total: r.arred(x.total), frete: x.frete, frete_nome: t.FRETES[x.frete] || '',
			destinatario: x.destinatario, cidade: x.cidade, uf: x.uf, cte: n(x.cte) || null,
		})),
	};
}

/** O que vale para o lote todo, lido uma vez: empresa e transação. */
async function contexto(config, { req }) {
	const empresa = await c.empresa(config.filial, { req });
	const transacao = empresa.transacoes.find((x) => x.codigo === config.transacao);
	const serie = transacao && transacao.series.find((x) => x.codigo === config.serie);
	const erros = [];
	if (!transacao) erros.push('A transação escolhida não emite CT-e nesta empresa ou não está liberada para você.');
	else if (!serie) erros.push('A série escolhida não é da transação.');
	else if (serie.numeracao === t.NUMERACAO.MANUAL) erros.push('A série é de número informado: para gerar em lote, escolha uma série de numeração automática.');
	return { empresa, financeiro: Boolean(transacao && transacao.gera_financeiro), erros };
}

const recusar = (erros) => { throw new c.ErroCadastroCte(422, `Corrija antes de continuar:<br>- ${erros.join('<br>- ')}`, { erros }); };

/** Configuração conferida e o contexto do lote; 422 com todos os problemas. */
async function preparar(body, { req, filialLiberada }) {
	await c.exigirEstrutura();
	const { config, problemas } = l.configurar(body && body.config);
	const codigos = [...new Set((Array.isArray(body && body.notas) ? body.notas : []).map(r.inteiro).filter(Boolean))];
	if (!codigos.length) problemas.push('Marque ao menos uma nota.');
	if (codigos.length > l.LIMITE_NOTAS) problemas.push(`São no máximo ${l.LIMITE_NOTAS} notas por vez (${codigos.length} marcadas).`);
	if (problemas.length) recusar(problemas);
	if (!(await filialLiberada(config.filial))) throw new c.ErroCadastroCte(404, 'Empresa não encontrada ou não liberada para você.');
	const ctx = await contexto(config, { req });
	if (ctx.erros.length) recusar(ctx.erros);
	return { config, codigos, ctx };
}

/** Parcelas do frete pela forma escolhida no lote ou, sem ela, a do cadastro de quem paga. */
async function parcelasDoFrete(valor, { config, ctx, tomador }) {
	if (!ctx.financeiro) return { parcelas: null, pendencias: [] };
	const forma = config.recebimento.forma || n(tomador && tomador.forma_pagamento);
	const tipo = config.recebimento.tipo || n(tomador && tomador.tipo_recebimento);
	const faltam = [forma ? '' : 'forma de pagamento', tipo ? '' : 'tipo de recebimento'].filter(Boolean);
	if (faltam.length) return { parcelas: null, pendencias: [`${tomador ? tomador.nome : 'Quem paga o frete'} não tem ${faltam.join(' nem ')} no cadastro: escolha no lote ou acerte o cadastro.`] };
	try {
		return { parcelas: await c.parcelas({ total: valor, base: config.data_emissao, forma, tipo }), pendencias: [] };
	} catch (e) {
		if (!(e instanceof c.ErroCadastroCte)) throw e;
		return { parcelas: null, pendencias: [e.message] };
	}
}

/** CFOP que servem para o percurso e o do lote (pelo final escolhido ou o único possível). */
async function cfopDoGrupo([nota], config) {
	const lista = await c.cfops({ filial: config.filial, transacao: config.transacao, ufInicio: nota.inicio.uf, ufFim: nota.fim ? nota.fim.uf : '' });
	const escolhido = config.cfop ? lista.find((x) => r.digitos(x.codigo).slice(-3) === config.cfop) : lista.length === 1 ? lista[0] : null;
	return { lista, codigo: escolhido ? escolhido.codigo : '' };
}

/** Quem paga o frete do grupo (parte do cadastro de clientes) ou a pendência. */
async function tomadorDoGrupo([nota], config, outros) {
	const papel = l.papelDoTomador(nota, config);
	if (papel === '0') return { papel, parte: nota.remetente };
	if (papel === '3') return { papel, parte: nota.destinatario };
	if (!config.tomador.cliente) return { papel, parte: null, pendencia: 'O frete da nota é por conta de terceiros: em "Quem paga o frete", escolha "Outro cliente" para esta nota.' };
	if (!outros.has(config.tomador.cliente)) outros.set(config.tomador.cliente, c.parte('cliente', config.tomador.cliente));
	return { papel, parte: await outros.get(config.tomador.cliente) };
}

/** Resumo de um CT-e do lote para a tela. */
function resumo({ grupo, carga, tomador, cfop, frete, parcelas, pendencias, avisos }) {
	const [x] = grupo;
	const parte = (p) => (p ? { codigo: p.codigo, nome: p.nome, cidade: p.municipio_nome, uf: p.uf } : null);
	return {
		id: grupo.map((g) => g.documento.nota).join('-'), notas: grupo.map((g) => ({ codigo: g.documento.nota, numero: g.documento.numero, total: g.documento.total })),
		remetente: parte(x.remetente), destinatario: parte(x.destinatario), tomador: { papel: tomador.papel, papel_nome: t.TOMADORES[tomador.papel], nome: tomador.parte ? tomador.parte.nome : '' },
		carga, cfop: cfop.codigo, cfops: cfop.lista, frete, parcelas: parcelas ? parcelas.parcelas.length : 0, pendencias: [...new Set(pendencias)], avisos: [...new Set(avisos)],
	};
}

/**
 * Simulação do lote: o que será gerado e o que impede cada CT-e. O frete e o CFOP que faltam não entram nas pendências: a tela
 * deixa preencher os dois antes de gerar.
 * @returns {Promise<{ itens: object[], recusadas: { nota, numero, motivo }[], total_frete: number }>}
 */
async function conferir(body, { req = {}, filialLiberada, visiveis }) {
	const { config, codigos, ctx } = await preparar(body, { req, filialLiberada });
	const vistas = new Set(await visiveis(codigos));
	const usadas = await ctesDasNotas(codigos);
	const recusadas = [];
	const lidas = (await emParalelo(codigos, async (codigo) => {
		const fora = (motivo, numero = null) => { recusadas.push({ nota: codigo, numero, motivo }); return null; };
		if (!vistas.has(codigo)) return fora('Nota não encontrada.');
		try {
			const x = await c.nota(codigo, { filialLiberada });
			if (usadas.has(codigo)) return fora(`A nota já está no CT-e nº ${usadas.get(codigo).numero}.`, x.documento.numero);
			return x;
		} catch (e) {
			if (!(e instanceof c.ErroCadastroCte)) throw e;
			return fora(e.message);
		}
	})).filter(Boolean);

	const outros = new Map();
	const grupos = l.agrupar(lidas, config).map((grupo) => ({ grupo, carga: l.cargaDoGrupo(grupo, config) }));
	const partes = config.frete.tipo === 'TOTAL' ? l.ratear(config.frete.valor, grupos.map((g) => g.carga.valor)) : [];
	const itens = await emParalelo(grupos, async ({ grupo, carga }, i) => {
		const calculado = config.frete.tipo === 'TOTAL' ? { valor: partes[i], motivo: '' } : l.freteDoGrupo(grupo, carga, config);
		const avisos = calculado.motivo ? [calculado.motivo] : [];
		const tomador = await tomadorDoGrupo(grupo, config, outros);
		const cfop = await cfopDoGrupo(grupo, config);
		const base = { grupo, carga, tomador, cfop, frete: calculado.valor, avisos };
		const deCara = [...grupo.flatMap((x) => x.avisos), ...(tomador.pendencia ? [tomador.pendencia] : [])];
		if (!cfop.lista.length) deCara.push('As regras de CFOP da transação não têm código para este percurso.');
		if (deCara.length) return resumo({ ...base, pendencias: deCara });
		// Sem o frete ou o CFOP, confere o restante com um valor qualquer: os dois são preenchidos na tela
		const valor = calculado.valor || 100;
		const { parcelas, pendencias } = await parcelasDoFrete(valor, { config, ctx, tomador: tomador.parte });
		const corpo = l.montarCorpo({ grupo, carga, config, empresa: ctx.empresa, tomador: tomador.parte, frete: valor, cfop: cfop.codigo || cfop.lista[0].codigo, parcelas });
		const { dados: d, problemas } = r.normalizar(corpo);
		const banco = await gravacao.conferirNoBanco(d, { req, filialLiberada });
		const semUnidade = carga.itens.filter((x) => !x.unidade).map((x) => `"${x.unidade_original || 'sem unidade'}"`);
		const daCarga = semUnidade.length ? [`O CT-e não aceita a unidade ${semUnidade.join(', ')} da nota: em "Unidade não aceita", escolha a que vai no CT-e.`] : [];
		const doBanco = parcelas ? banco.problemas : banco.problemas.filter((x) => !pendencias.length || !/informe as parcelas/.test(x));
		const calculo = banco.empresa && t.UFS.includes(d.inicio.uf) && t.UFS.includes(d.fim.uf) ? await impostos.doCte(d) : { erros: [], avisos: [] };
		return resumo({ ...base, parcelas, pendencias: [...pendencias, ...daCarga, ...problemas.filter((x) => !/^Escolha a unidade da quantidade/.test(x)), ...doBanco, ...calculo.erros], avisos: [...avisos, ...calculo.avisos] });
	});
	return { itens, recusadas, total_frete: r.arred(itens.reduce((s, x) => s + x.frete, 0)), notas: codigos.length };
}

/**
 * Grava um CT-e do lote, com as notas e o frete que a tela mostrou na conferência.
 * @param {object} body { config, notas, frete, cfop }
 * @returns o mesmo de gravacao.salvar
 */
async function gerar(body, { req = {}, filialLiberada, visiveis }) {
	const { config, codigos, ctx } = await preparar(body, { req, filialLiberada });
	const frete = r.arred(r.numero(body.frete));
	if (!(frete > 0)) recusar(['Informe o valor do frete.']);
	if ((await visiveis(codigos)).length !== codigos.length) throw new c.ErroCadastroCte(404, 'Nota não encontrada.');
	return b.emTransacao(null, async (tr) => {
		// Trava as notas antes de qualquer leitura: dois lotes ao mesmo tempo não geram dois CT-e da mesma nota
		await b.consultar(`SELECT CODIGO FROM ${PRI()}.cad_nf WHERE CODIGO IN (:codigos) ORDER BY CODIGO FOR UPDATE`, { codigos }, tr);
		const [usada] = await ctesDasNotas(codigos, tr);
		const lidas = [];
		for (const codigo of codigos) lidas.push(await c.nota(codigo, { filialLiberada }, tr));
		if (usada) {
			const nota = lidas.find((x) => x.documento.nota === usada[0]);
			throw new c.ErroCadastroCte(409, `A nota ${nota.documento.numero} já está no CT-e nº ${usada[1].numero}.`);
		}
		const grupos = l.agrupar(lidas, { ...config, juntar: true });
		if (grupos.length !== 1) recusar(['As notas do CT-e têm de ter o mesmo remetente, destinatário e pagador do frete. Confira o lote de novo.']);
		const [grupo] = grupos;
		const tomador = await tomadorDoGrupo(grupo, config, new Map());
		const pendencias = [...grupo.flatMap((x) => x.avisos), ...(tomador.pendencia ? [tomador.pendencia] : [])];
		if (pendencias.length) recusar(pendencias);
		const financeiro = await parcelasDoFrete(frete, { config, ctx, tomador: tomador.parte });
		if (financeiro.pendencias.length) recusar(financeiro.pendencias);
		const cfop = r.digitos(body.cfop) || r.digitos((await cfopDoGrupo(grupo, config)).codigo);
		const corpo = l.montarCorpo({ grupo, carga: l.cargaDoGrupo(grupo, config), config, empresa: ctx.empresa, tomador: tomador.parte, frete, cfop, parcelas: financeiro.parcelas });
		return gravacao.salvar(corpo, { req, filialLiberada, transacao: tr });
	});
}

module.exports = { notas, ctesDasNotas, conferir, gerar };
