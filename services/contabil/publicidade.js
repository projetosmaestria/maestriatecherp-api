const { QueryTypes } = require('sequelize');
const principal = require('../../databases/sq_principal');
const filiais = require('../../utils/filiais_usuario');
const balancete = require('./balancete');
const base = require('./previsto_realizado');
const trimestral = require('./previsto_realizado_trimestral');

const { ErroLote } = base;

/*
 * Contábil > Planejamento e realização em publicidade (SAX desktop: CONTABIL/u_PlanejamentoRealizacaoPublicidade.pas,
 * a planilha do botão Excel, feita para o fundo de promoção do ALAC). Levantamento e decisões em
 * docs/contabil/previsto_realizado/03_publicidade.md.
 *
 * O relatório mostra o realizado de janeiro até a competência escolhida das contas de resultado marcadas para a
 * empresa (contabil_publicidade): receitas (natureza C), despesas (natureza D) e as receitas marcadas como
 * "recuperação de despesa", que aparecem no bloco das despesas e abatem o gasto. Saldo do mês = receitas +
 * recuperações − despesas, contando cada conta analítica das marcadas uma vez (também as que estão abaixo de uma
 * sintética marcada); saldo acumulado = saldo anterior (contabil_competencia.SALDO_ACUMULADO_PUBLICIDADE de dezembro
 * do ano anterior, como o desktop) + os saldos dos meses.
 *
 * Diferenças para o desktop (defeitos registrados no levantamento): o realizado é calculado na hora a partir dos
 * lançamentos (sem apuração e encerramento A/E), pela natureza e com sinal, em vez de contabil_saldos; os valores ficam
 * no mês do lançamento; as despesas são só as marcadas; a recuperação de despesa é uma marcação da conta (o desktop
 * fixava a conta 134); a coluna Total do saldo acumulado é o acumulado do último mês.
 */

const CONTAS = {
	todas: 'Todas as contas',
	totalizadoras: 'Totalizadoras (sintéticas)',
	operacionais: 'Operacionais (analíticas)',
};
const BLOCOS = { R: 'Receitas', D: 'Despesas' };

const consultar = (sql, replacements, transaction) => principal.query(sql, { replacements, type: QueryTypes.SELECT, transaction });
const inteiro = (valor) => (/^\s*\d+\s*$/.test(String(valor ?? '')) ? parseInt(valor, 10) : NaN);
const centavos = (v) => Math.round((Number(v) || 0) * 100);
const reais = (c) => Math.round(c) / 100;
const sn = (v, padrao = 'N') => (['S', 'N'].includes(String(v || '').toUpperCase()) ? String(v).toUpperCase() : padrao);

/** Empresa do filtro, existente e liberada; acrescenta os problemas na lista. */
async function empresaLiberada(req, valor, problemas) {
	const filial = inteiro(valor) > 0 ? inteiro(valor) : 0;
	if (!filial) {
		problemas.push('Escolha a empresa.');
		return { filial: 0, empresa: null };
	}
	const empresa = await balancete.empresaDoFiltro(filial);
	if (!empresa) problemas.push(`A empresa ${filial} não existe.`);
	else if (!(await filiais.liberada(req, filial))) problemas.push(`A empresa ${filial} não está liberada para você (Colaboradores > Liberação de filial).`);
	return { filial, empresa };
}

const exercicioValido = (v) => {
	const e = inteiro(v);
	return e > 1900 && e < 2100 ? e : null;
};

/** Lê e confere os filtros do relatório; lança ErroLote('invalido') com a lista completa dos problemas. */
async function lerFiltros(req, q) {
	const problemas = [];
	const { filial, empresa } = await empresaLiberada(req, q.filial, problemas);
	const exercicio = exercicioValido(q.exercicio);
	if (!exercicio) problemas.push('Informe o exercício (ano com 4 dígitos).');
	const ate = inteiro(q.ate);
	if (!(ate >= 1 && ate <= 12)) problemas.push('Informe até qual competência (mês de 1 a 12).');
	if (problemas.length) throw new ErroLote('invalido', problemas.join(' '), { erros: problemas });
	return {
		filial, empresa, exercicio, ate,
		contas: CONTAS[q.contas] ? q.contas : 'todas',
		zeradas: sn(q.zeradas),
	};
}

/** Contas marcadas da empresa: Map(conta → { recuperacao }). */
async function contasMarcadas(filial, transaction) {
	const linhas = await consultar(`SELECT ID_CONTA conta, COALESCE(RECUPERACAO, 'N') recuperacao FROM contabil_publicidade
		WHERE FILIAL = :filial AND ID_CONTA > 0 ORDER BY ID`, { filial }, transaction);
	const mapa = new Map();
	for (const l of linhas) {
		const conta = Number(l.conta);
		if (!mapa.has(conta)) mapa.set(conta, { recuperacao: l.recuperacao === 'S' });
	}
	return mapa;
}

/** Competência de dezembro do ano anterior, que guarda o saldo acumulado anterior (como o desktop). */
async function competenciaDoSaldoAnterior(filial, exercicio, transaction) {
	const [c] = await consultar(`SELECT CODIGO codigo, SALDO_ACUMULADO_PUBLICIDADE saldo FROM contabil_competencia
		WHERE FILIAL = :filial AND EXERCICIO = :ano AND COMPETENCIA = 12 ORDER BY CODIGO LIMIT 1`, { filial, ano: exercicio - 1 }, transaction);
	return c ? { codigo: Number(c.codigo), saldo: centavos(c.saldo) } : null;
}

/** Contas de resultado do plano contábil com o bloco pela natureza (C = receita, D = despesa). */
function contasDeResultado(plano) {
	return plano.filter((c) => c.tipo === 'R').map((c) => ({ ...c, rd: c.natureza === 'C' ? 'R' : 'D' }));
}

/**
 * Monta as linhas e os totais a partir dos dados lidos (sem banco).
 *   plano: planoDoBalancete; marcadas: Map(conta → { recuperacao }); movimento: Map(mês → Map(conta → { d, c }));
 *   saldoAnterior: centavos; f: filtros (ate, contas, zeradas).
 */
function montar({ plano, marcadas, movimento, saldoAnterior, f }) {
	const contas = contasDeResultado(plano);
	const porCodigo = new Map(contas.map((c) => [c.codigo, c]));
	const meses = [...Array(f.ate).keys()].map((i) => i + 1);
	const valores = new Map(meses.map((m) => [m, base.realizados(contas, movimento.get(m) || new Map())]));
	const analiticas = contas.filter((c) => c.ana_sin !== 'S');

	// Bloco de cada conta marcada: receita, despesa ou recuperação de despesa (receita marcada, no bloco das despesas)
	const escolhidas = [];
	for (const [codigo, marca] of marcadas) {
		const c = porCodigo.get(codigo);
		if (!c) continue;
		const recuperacao = c.rd === 'R' && marca.recuperacao;
		escolhidas.push({ ...c, bloco: c.rd === 'D' || recuperacao ? 'D' : 'R', recuperacao });
	}

	// Analíticas cobertas por cada grupo (a própria ou as abaixo de uma sintética marcada), cada uma uma vez só
	const cobertas = { recuperacao: new Set(), R: new Set(), D: new Set() };
	const cobrir = (c, conjunto) => {
		if (c.ana_sin !== 'S') conjunto.add(c.codigo);
		else for (const a of analiticas) if (a.rd === c.rd && balancete.abaixoDe(a.cod_contabil, c.cod_contabil)) conjunto.add(a.codigo);
	};
	for (const c of escolhidas) cobrir(c, c.recuperacao ? cobertas.recuperacao : cobertas[c.rd]);
	for (const codigo of cobertas.recuperacao) cobertas.R.delete(codigo);

	const linhas = [];
	for (const bloco of ['R', 'D']) {
		const doBloco = escolhidas.filter((c) => c.bloco === bloco).sort((a, b) => (a.recuperacao - b.recuperacao) || balancete.comparar(a, b));
		for (const c of doBloco) {
			const sintetica = c.ana_sin === 'S';
			if (f.contas === 'totalizadoras' && !sintetica) continue;
			if (f.contas === 'operacionais' && sintetica) continue;
			const mesesConta = meses.map((m) => valores.get(m).get(c.codigo) || 0);
			const comValor = mesesConta.some((v) => v !== 0);
			if (f.zeradas !== 'S' && !comValor) continue;
			linhas.push({
				conta: c.codigo,
				cod_contabil: c.cod_contabil,
				nome: c.nome,
				natureza: c.natureza,
				sintetica,
				nivel: balancete.profundidade(c.cod_contabil),
				bloco,
				bloco_texto: BLOCOS[bloco],
				recuperacao: c.recuperacao,
				ativa: c.ativa,
				meses: mesesConta.map(reais),
				total: reais(mesesConta.reduce((t, v) => t + v, 0)),
			});
		}
	}

	// Totais por mês: receitas, recuperações, despesas, saldo do mês e acumulado
	const somar = (conjunto, m) => [...conjunto].reduce((t, codigo) => t + (valores.get(m).get(codigo) || 0), 0);
	let acumulado = saldoAnterior;
	const totaisMes = meses.map((m) => {
		const receitas = somar(cobertas.R, m);
		const recuperacoes = somar(cobertas.recuperacao, m);
		const despesas = somar(cobertas.D, m);
		const saldo = receitas + recuperacoes - despesas;
		acumulado += saldo;
		return { receitas, recuperacoes, despesas, saldo, acumulado };
	});
	const soma = (campo) => totaisMes.reduce((t, x) => t + x[campo], 0);
	const emReais = (x) => Object.fromEntries(Object.entries(x).map(([k, v]) => [k, reais(v)]));
	return {
		linhas,
		totais: {
			meses: totaisMes.map(emReais),
			ano: emReais({
				receitas: soma('receitas'), recuperacoes: soma('recuperacoes'), despesas: soma('despesas'), saldo: soma('saldo'),
				acumulado: totaisMes.length ? totaisMes[totaisMes.length - 1].acumulado : saldoAnterior,
			}),
		},
		contas_marcadas: escolhidas.length,
		tem_recuperacao: cobertas.recuperacao.size > 0,
	};
}

/** GET /contabil_publicidade — o relatório (filial, exercicio, ate, contas, zeradas). */
async function consultarRelatorio(req, q) {
	const f = await lerFiltros(req, q);
	const [plano, marcadas, movimento, situacoes, anterior] = await Promise.all([
		balancete.planoDoBalancete({ todas: true }),
		contasMarcadas(f.filial),
		trimestral.realizadoAte(f.filial, f.exercicio, f.ate),
		balancete.situacoesDoExercicio(f.filial, f.exercicio),
		competenciaDoSaldoAnterior(f.filial, f.exercicio),
	]);
	const saldoAnterior = anterior ? anterior.saldo : 0;
	const r = montar({ plano, marcadas, movimento, saldoAnterior, f });
	const meses = base.NOMES_MESES.map((nome, i) => {
		const mes = i + 1;
		const situacao = situacoes.get(mes) || null;
		return {
			mes,
			nome,
			curto: balancete.MESES_CURTOS[i],
			no_periodo: mes <= f.ate,
			situacao,
			situacao_texto: balancete.textoSituacao(situacao),
			provisorio: mes <= f.ate && situacao !== 'E',
		};
	});
	const nomeAte = base.NOMES_MESES[f.ate - 1].toLowerCase();
	return {
		empresa: f.empresa,
		exercicio: f.exercicio,
		ate: f.ate,
		meses,
		periodo_texto: f.ate > 1 ? `Janeiro a ${nomeAte} de ${f.exercicio}` : `Janeiro de ${f.exercicio}`,
		provisorio: meses.some((m) => m.provisorio),
		saldo_anterior: {
			valor: reais(saldoAnterior),
			competencia: `12/${f.exercicio - 1}`,
			existe: !!anterior,
			texto: anterior
				? `Saldo acumulado até dezembro de ${f.exercicio - 1}`
				: `A competência 12/${f.exercicio - 1} não está cadastrada: o saldo anterior fica zerado e não pode ser gravado.`,
		},
		filtros: { contas: f.contas, contas_texto: CONTAS[f.contas], zeradas: f.zeradas },
		configurado: r.contas_marcadas > 0,
		contas_marcadas: r.contas_marcadas,
		tem_recuperacao: r.tem_recuperacao,
		total: r.linhas.length,
		totais: r.totais,
		data: r.linhas,
	};
}

/** Última competência encerrada da empresa no ano (o padrão do desktop), ou o mês atual. */
async function competenciaPadrao(filial, ano, mesAtual) {
	if (!filial) return mesAtual;
	const [u] = await consultar(`SELECT MAX(COMPETENCIA) mes FROM contabil_competencia WHERE FILIAL = :filial AND EXERCICIO = :ano AND STATUS = 'E'`, { filial, ano });
	return Number(u && u.mes) || mesAtual;
}

/** GET /contabil_publicidade/opcoes — empresas liberadas, a inicial (a primeira com contas marcadas), ano e competência. */
async function opcoes(req) {
	const o = await balancete.opcoes(req);
	const hoje = o.hoje || balancete.hoje();
	const ano = Number(hoje.slice(0, 4));
	const mesAtual = Number(hoje.slice(5, 7));
	let inicial = o.filial_inicial;
	const comContas = new Set((await consultar('SELECT DISTINCT FILIAL filial FROM contabil_publicidade WHERE FILIAL > 0 AND ID_CONTA > 0', {})).map((c) => Number(c.filial)));
	if (inicial && !comContas.has(inicial)) {
		const outra = (o.empresas || []).find((e) => comContas.has(Number(e.valor)));
		if (outra) inicial = Number(outra.valor);
	}
	return {
		empresas: o.empresas,
		filial_inicial: inicial,
		exercicio_inicial: ano,
		ate_inicial: await competenciaPadrao(inicial, ano, mesAtual),
		hoje,
		contas: Object.entries(CONTAS).map(([valor, texto]) => ({ valor, texto })),
	};
}

/** GET /contabil_publicidade/contas?filial= — contas de resultado ativas (ou marcadas) com a marcação da empresa. */
async function contasDaEmpresa(req, q) {
	const problemas = [];
	const { filial, empresa } = await empresaLiberada(req, q.filial, problemas);
	if (problemas.length) throw new ErroLote('invalido', problemas.join(' '), { erros: problemas });
	const [plano, marcadas] = await Promise.all([balancete.planoDoBalancete({ todas: true }), contasMarcadas(filial)]);
	const lista = contasDeResultado(plano)
		.filter((c) => c.ativa || marcadas.has(c.codigo))
		.sort(balancete.comparar)
		.map((c) => {
			const marca = marcadas.get(c.codigo);
			return {
				conta: c.codigo, cod_contabil: c.cod_contabil, nome: c.nome, sintetica: c.ana_sin === 'S',
				nivel: balancete.profundidade(c.cod_contabil), ativa: c.ativa,
				marcada: !!marca, recuperacao: !!(marca && marca.recuperacao && c.rd === 'R'),
			};
		});
	const receitas = lista.filter((c) => porNatureza(plano, c.conta) === 'C');
	const despesas = lista.filter((c) => porNatureza(plano, c.conta) !== 'C');
	return { empresa, receitas, despesas };
}

const porNatureza = (plano, codigo) => {
	const c = plano.find((x) => x.codigo === codigo);
	return c ? c.natureza : 'D';
};

/** Texto das contas para a auditoria: "4.1.01 Nome (reduzido 12)", uma por linha, em ordem. */
function textoContas(lista) {
	return lista.map((c) => `${c.cod_contabil} ${c.nome} (reduzido ${c.codigo})`).join('; ');
}

/**
 * PUT /contabil_publicidade/contas — grava as contas marcadas da empresa numa transação.
 *   corpo: { filial, receitas: [códigos], despesas: [códigos], recuperacao: [códigos de receitas] }
 * Devolve { antes, depois } (textos por bloco) para a auditoria.
 */
async function gravarContas(req, corpo = {}) {
	const problemas = [];
	const { filial, empresa } = await empresaLiberada(req, corpo.filial, problemas);
	const lerLista = (v, rotulo) => {
		if (v === undefined || v === null) return [];
		if (!Array.isArray(v)) {
			problemas.push(`A lista de ${rotulo} é inválida.`);
			return [];
		}
		const codigos = v.map(inteiro);
		if (codigos.some((n) => !(n > 0))) problemas.push(`A lista de ${rotulo} tem um código inválido.`);
		return [...new Set(codigos.filter((n) => n > 0))];
	};
	const receitas = lerLista(corpo.receitas, 'receitas');
	const despesas = lerLista(corpo.despesas, 'despesas');
	const recuperacao = lerLista(corpo.recuperacao, 'recuperações de despesa');
	const plano = await balancete.planoDoBalancete({ todas: true });
	const porCodigo = new Map(contasDeResultado(plano).map((c) => [c.codigo, c]));
	const conferir = (lista, natureza, rotulo) => {
		for (const codigo of lista) {
			const c = porCodigo.get(codigo);
			if (!c) problemas.push(`A conta ${codigo} não existe no plano contábil ou não é uma conta de resultado.`);
			else if (c.natureza !== natureza) problemas.push(`A conta ${c.cod_contabil} ${c.nome} não é de ${rotulo}.`);
		}
	};
	conferir(receitas, 'C', 'receita (natureza crédito)');
	conferir(despesas, 'D', 'despesa (natureza débito)');
	for (const codigo of recuperacao) if (!receitas.includes(codigo)) problemas.push(`A conta ${codigo} marcada como recuperação de despesa precisa estar entre as receitas.`);
	if (problemas.length) throw new ErroLote('invalido', problemas.join(' '), { erros: problemas });

	const descrever = (mapa) => {
		const lista = (cond) => textoContas([...mapa.entries()].filter(cond).map(([codigo]) => porCodigo.get(codigo)).filter(Boolean).sort(balancete.comparar));
		return {
			receitas: lista(([codigo, m]) => porCodigo.get(codigo) && porCodigo.get(codigo).natureza === 'C' && !m.recuperacao),
			recuperacao: lista(([codigo, m]) => porCodigo.get(codigo) && porCodigo.get(codigo).natureza === 'C' && m.recuperacao),
			despesas: lista(([codigo]) => porCodigo.get(codigo) && porCodigo.get(codigo).natureza !== 'C'),
		};
	};
	return principal.transaction(async (transaction) => {
		const antes = await contasMarcadas(filial, transaction);
		await principal.query('DELETE FROM contabil_publicidade WHERE FILIAL = :filial', { replacements: { filial }, transaction });
		const novas = [
			...despesas.map((conta) => [conta, 'D', 'N']),
			...receitas.map((conta) => [conta, 'C', recuperacao.includes(conta) ? 'S' : 'N']),
		];
		for (const [conta, dc, rec] of novas) {
			await principal.query('INSERT INTO contabil_publicidade (FILIAL, ID_CONTA, DEB_CRE, RECUPERACAO) VALUES (:filial, :conta, :dc, :rec)', {
				replacements: { filial, conta, dc, rec }, transaction,
			});
		}
		const depois = new Map(novas.map(([conta, , rec]) => [conta, { recuperacao: rec === 'S' }]));
		return { empresa, antes: descrever(antes), depois: descrever(depois), quantidade: novas.length };
	});
}

/**
 * PUT /contabil_publicidade/saldo_anterior — grava o saldo acumulado anterior do exercício (em dezembro do ano
 * anterior, como o desktop). corpo: { filial, exercicio, valor }. 422 se a competência 12 do ano anterior não existe.
 */
async function gravarSaldoAnterior(req, corpo = {}) {
	const problemas = [];
	const { filial, empresa } = await empresaLiberada(req, corpo.filial, problemas);
	const exercicio = exercicioValido(corpo.exercicio);
	if (!exercicio) problemas.push('Informe o exercício (ano com 4 dígitos).');
	const texto = String(corpo.valor ?? '').trim();
	const valor = Number(texto.includes(',') ? texto.replace(/\./g, '').replace(',', '.') : texto);
	if (texto === '' || !Number.isFinite(valor)) problemas.push('Informe o saldo acumulado anterior (valor em reais).');
	else if (Math.abs(valor) >= 100000000) problemas.push('O saldo acumulado anterior precisa ser menor que 100.000.000,00.');
	if (problemas.length) throw new ErroLote('invalido', problemas.join(' '), { erros: problemas });
	const competencia = await competenciaDoSaldoAnterior(filial, exercicio);
	if (!competencia) {
		const msg = `A competência 12/${exercicio - 1} da empresa ${filial} não está cadastrada (Contabilidade > Competências): o saldo anterior fica gravado nela.`;
		throw new ErroLote('invalido', msg, { erros: [msg] });
	}
	const novo = centavos(valor);
	await principal.query('UPDATE contabil_competencia SET SALDO_ACUMULADO_PUBLICIDADE = :valor WHERE CODIGO = :codigo', {
		replacements: { valor: reais(novo), codigo: competencia.codigo },
	});
	return { empresa, exercicio, competencia: competencia.codigo, antes: reais(competencia.saldo), depois: reais(novo) };
}

module.exports = {
	CONTAS, lerFiltros, montar, consultar: consultarRelatorio, opcoes, contasDaEmpresa, gravarContas, gravarSaldoAnterior,
	competenciaDoSaldoAnterior, ErroLote,
};
