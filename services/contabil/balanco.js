const { QueryTypes } = require('sequelize');
const principal = require('../../databases/sq_principal');
const filiais = require('../../utils/filiais_usuario');
const balancete = require('./balancete');
const { ErroLote } = require('./lote');

/*
 * Contábil > Balanço patrimonial: só leitura. O desktop não tem esse relatório. Decisões 8 a 10 em
 * docs/contabil/balanco_dre_encerramento/01_levantamento.md.
 *
 *   - posição no fim do mês escolhido, ao lado do fim do exercício anterior (31/12);
 *   - uma empresa por vez, só as liberadas ao usuário;
 *   - as linhas seguem o plano contábil: as contas do tipo A formam o ativo, as do P o passivo e as do L o patrimônio
 *     líquido. Cada sintética soma só as analíticas do tipo da própria seção: num plano em que "2 Passivo" tem "2.4
 *     Patrimônio líquido" abaixo dele, o passivo não soma o patrimônio líquido;
 *   - todas as contas do plano entram, mesmo as desmarcadas no balancete: sem uma delas o balanço não fecha;
 *   - saldo das patrimoniais: a mesma regra do balancete (saldo do último encerramento + lançamentos depois dele);
 *   - resultado ainda não transferido (contas R): somado dos LANÇAMENTOS, e não de contabil_saldos, que guarda o
 *     movimento do mês antes do zeramento. Com o encerramento feito, a soma dá zero. Aparece no patrimônio líquido,
 *     separado entre o exercício e os exercícios anteriores não encerrados;
 *   - ativo diferente de passivo + patrimônio líquido: devolve a diferença e o que se sabe dela;
 *   - conferência do plano: contas que parecem mal classificadas. É só um aviso; quem corrige é o usuário, no plano.
 */

const SECOES = { A: 'Ativo', P: 'Passivo', L: 'Patrimônio líquido' };
const NOME_TIPO = { ...SECOES, R: 'Resultado', C: 'Compensação' };
const FIM_DO_MES = (ano, mes) => new Date(Date.UTC(ano, mes, 0)).getUTCDate();

const consultar = (sql, replacements) => principal.query(sql, { replacements, type: QueryTypes.SELECT });
const inteiro = (valor) => (/^\s*\d+\s*$/.test(String(valor ?? '')) ? parseInt(valor, 10) : NaN);
const centavos = (v) => Math.round((Number(v) || 0) * 100);
const reais = (c) => Math.round(c) / 100;
const semAcento = (t) => String(t || '').normalize('NFD').replace(/[\u0300-\u036f]/g, '').toLowerCase();
const dataTexto = (ano, mes) => `${FIM_DO_MES(ano, mes)}/${String(mes).padStart(2, '0')}/${ano}`;

/** Lê e confere os filtros; lança ErroLote('invalido') com a lista completa dos problemas. */
async function lerFiltros(req, q) {
	const problemas = [];
	const filial = inteiro(q.filial) > 0 ? inteiro(q.filial) : 0;
	let empresa = null;
	if (!filial) problemas.push('Escolha a empresa.');
	else {
		empresa = await balancete.empresaDoFiltro(filial);
		if (!empresa) problemas.push(`A empresa ${filial} não existe.`);
		else if (!(await filiais.liberada(req, filial))) problemas.push(`A empresa ${filial} não está liberada para você (Colaboradores > Liberação de filial).`);
	}
	const exercicio = inteiro(q.exercicio);
	if (!(exercicio > 1900 && exercicio < 2100)) problemas.push('Informe o exercício (ano com 4 dígitos).');
	const mes = inteiro(q.mes);
	if (!(mes >= 1 && mes <= 12)) problemas.push('Informe o mês (1 a 12).');
	const nivel = q.nivel === undefined || q.nivel === '' ? 0 : inteiro(q.nivel);
	if (!(nivel >= 0 && nivel <= 20)) problemas.push('Nível de detalhe inválido.');
	if (problemas.length) throw new ErroLote('invalido', problemas.join(' '), { erros: problemas });
	return { filial, empresa, exercicio, mes, nivel, zeradas: q.zeradas === 'S' ? 'S' : 'N' };
}

/**
 * Lançamentos de cada conta até o fim do período, com o crédito positivo, separados por exercício: `antigos` (antes do
 * exercício anterior), `anterior` (o exercício anterior) e `atual` (o exercício, até o mês).
 */
async function lancamentosPorConta({ filial, exercicio, mes }) {
	const parte = (coluna, sinal) => `SELECT ${coluna} conta, lo.EXERCICIO ano, ${sinal}m.VALOR valor
		FROM contabil_lote_mvto m JOIN contabil_lote lo ON lo.ID_LOTE = m.LIG_ID_LOTE
		WHERE m.ID_MVTO <> 0 AND lo.FILIAL = :filial AND (lo.EXERCICIO * 100 + lo.COMPETENCIA) <= :ate AND ${coluna} > 0`;
	const linhas = await consultar(`SELECT x.conta, SUM(IF(x.ano < :ano - 1, x.valor, 0)) antigos,
			SUM(IF(x.ano = :ano - 1, x.valor, 0)) anterior, SUM(IF(x.ano = :ano, x.valor, 0)) atual
		FROM (${parte('m.LIG_ID_DEBITO', '-')} UNION ALL ${parte('m.LIG_ID_CREDITO', '')}) x GROUP BY x.conta`,
	{ filial, ano: exercicio, ate: exercicio * 100 + mes });
	return linhas.map((l) => ({ conta: Number(l.conta), antigos: centavos(l.antigos), anterior: centavos(l.anterior), atual: centavos(l.atual) }));
}

/** Uma seção (A, P ou L): as contas dela e o total, nas duas datas. Ativo com o devedor positivo; os demais, o credor. */
function montarSecao(tipo, { plano, saldos, saldosAntes, f }) {
	const sinal = tipo === 'A' ? -1 : 1;
	const valor = (mapa, codigo) => sinal * (mapa.get(codigo) || 0) + 0;
	const analiticas = plano.filter((c) => c.tipo === tipo && c.ana_sin !== 'S')
		.map((conta) => ({ conta, saldo: valor(saldos, conta.codigo), anterior: valor(saldosAntes, conta.codigo) }));
	const somar = (lista) => lista.reduce((t, x) => ({ saldo: t.saldo + x.saldo, anterior: t.anterior + x.anterior }), { saldo: 0, anterior: 0 });
	const noNivel = (c) => !f.nivel || balancete.profundidade(c.cod_contabil) < f.nivel;
	const sinteticas = plano.filter((c) => c.tipo === tipo && c.ana_sin === 'S' && noNivel(c))
		.map((conta) => ({ conta, ...somar(analiticas.filter((a) => balancete.abaixoDe(a.conta.cod_contabil, conta.cod_contabil))) }));
	// Analítica além do nível some dentro da sintética; sem uma sintética da seção acima dela, continua aparecendo
	const visiveis = analiticas.filter((a) => noNivel(a.conta)
		|| !sinteticas.some((s) => balancete.abaixoDe(a.conta.cod_contabil, s.conta.cod_contabil)));
	const linhas = [...sinteticas, ...visiveis]
		.filter((x) => x.saldo !== 0 || x.anterior !== 0 || (f.zeradas === 'S' && x.conta.ativa))
		.sort((a, b) => balancete.comparar(a.conta, b.conta))
		.map(({ conta, saldo, anterior }) => ({
			conta: conta.codigo, cod_contabil: conta.cod_contabil, nome: conta.nome, sintetica: conta.ana_sin === 'S',
			nivel: balancete.profundidade(conta.cod_contabil), ativa: conta.ativa, saldo: reais(saldo), anterior: reais(anterior),
		}));
	return { linhas, total: somar(analiticas) };
}

/** Monta o balanço a partir dos dados lidos (sem banco); saldos em centavos com o crédito positivo. */
function montar({ plano, saldos, saldosAntes, lancamentos, f }) {
	const dados = { plano, saldos, saldosAntes, f };
	const [ativo, passivo, pl] = ['A', 'P', 'L'].map((t) => montarSecao(t, dados));
	const contas = new Map(plano.filter((c) => c.ana_sin !== 'S').map((c) => [c.codigo, c]));

	// Resultado ainda não transferido e lançamentos em contas que o balanço não tem onde mostrar
	const resultado = { exercicio: { saldo: 0, anterior: 0 }, anteriores: { saldo: 0, anterior: 0 } };
	const fora = { contas: [], saldo: 0, anterior: 0 };
	for (const l of lancamentos) {
		const conta = contas.get(l.conta);
		if (conta && SECOES[conta.tipo]) continue;
		if (conta && conta.tipo === 'R') {
			resultado.exercicio.saldo += l.atual;
			resultado.exercicio.anterior += l.anterior;
			resultado.anteriores.saldo += l.antigos + l.anterior;
			resultado.anteriores.anterior += l.antigos;
			continue;
		}
		const saldo = l.antigos + l.anterior + l.atual;
		const anterior = l.antigos + l.anterior;
		if (!saldo && !anterior) continue;
		fora.contas.push(l.conta);
		fora.saldo += saldo;
		fora.anterior += anterior;
	}
	const linhasResultado = [
		['exercicio', 'Resultado do período (ainda não transferido)'],
		['anteriores', 'Resultado de exercícios anteriores não encerrados'],
	].filter(([k]) => resultado[k].saldo !== 0 || resultado[k].anterior !== 0)
		.map(([k, nome]) => ({ chave: k, nome, saldo: reais(resultado[k].saldo), anterior: reais(resultado[k].anterior) }));

	const totais = {};
	const partes = { saldo: null, anterior: null };
	for (const coluna of Object.keys(partes)) {
		const patrimonio = pl.total[coluna] + resultado.exercicio[coluna] + resultado.anteriores[coluna];
		const passivoPl = passivo.total[coluna] + patrimonio;
		const diferenca = ativo.total[coluna] - passivoPl;
		totais[coluna] = {
			ativo: reais(ativo.total[coluna]), passivo: reais(passivo.total[coluna]), patrimonio_liquido: reais(patrimonio),
			passivo_pl: reais(passivoPl), diferenca: reais(diferenca), confere: diferenca === 0,
			// Lançamentos em contas fora do balanço que explicam a diferença, e o que sobra sem explicação
			fora: reais(fora[coluna]), sem_explicacao: reais(diferenca - fora[coluna]),
		};
	}
	return {
		secoes: [
			{ tipo: 'A', nome: SECOES.A, linhas: ativo.linhas, saldo: totais.saldo.ativo, anterior: totais.anterior.ativo },
			{ tipo: 'P', nome: SECOES.P, linhas: passivo.linhas, saldo: totais.saldo.passivo, anterior: totais.anterior.passivo },
			{ tipo: 'L', nome: SECOES.L, linhas: pl.linhas, resultado: linhasResultado, saldo: totais.saldo.patrimonio_liquido, anterior: totais.anterior.patrimonio_liquido },
		],
		totais,
		fora: fora.contas.sort((a, b) => a - b).map((codigo) => {
			const c = plano.find((p) => p.codigo === codigo);
			const motivo = !c ? 'fora do plano contábil ou sem nome' : c.ana_sin === 'S' ? 'conta sintética'
				: c.tipo === 'C' ? 'conta de compensação' : 'conta sem tipo';
			return { conta: codigo, cod_contabil: c ? c.cod_contabil : '', nome: c ? c.nome : '', motivo };
		}),
	};
}

const PARECE_PL = /patrimonio liquido|capital social|^capital$|capital integralizado|reservas? (de|para) (capital|lucro|contingencia)|reserva legal|lucros? (ou|e|\/) prejuizos? acumulad|(lucros?|prejuizos?) acumulad/;
const PARECE_RESULTADO = /^(?!.*(futur|diferid|antecipad|seguinte|apropriar)).*\b(custos?|despesas?|receitas?|resultados?)\b/;
const REDUTORA = /^\s*\(\s*-|deprecia|amortiza|exaust|provis|perda|reducao|redutor|prejuizo|a integralizar|tesouraria|a apropriar|a vencer|duplicatas? descontada|distribu|antecipa/;

/**
 * Conferência do plano (decisão 10): uma linha por conta e motivo.
 *   grupo      tipo diferente do da conta de primeiro nível (patrimônio líquido dentro do passivo é o normal);
 *   patrimonio nome de patrimônio líquido com outro tipo; resultado: grupo com nome de resultado e tipo patrimonial;
 *   tipo       conta sem tipo; natureza: ativo credor, ou passivo e patrimônio líquido devedores, sem cara de redutora.
 */
function conferirPlano(plano, comSaldo = new Set()) {
	const itens = [];
	const deResultado = (c) => SECOES[c.tipo] && PARECE_RESULTADO.test(semAcento(c.nome));
	const topo = plano.filter((c) => !plano.some((m) => m.ana_sin === 'S' && balancete.abaixoDe(c.cod_contabil, m.cod_contabil)));
	for (const c of [...plano].sort(balancete.comparar)) {
		const nome = semAcento(c.nome);
		const incluir = (motivo, texto) => itens.push({
			conta: c.codigo, cod_contabil: c.cod_contabil, nome: c.nome, tipo: c.tipo, tipo_texto: NOME_TIPO[c.tipo] || 'Sem tipo',
			motivo, texto, com_saldo: comSaldo.has(c.codigo),
		});
		if (!NOME_TIPO[c.tipo]) { incluir('tipo', 'Conta sem tipo (ativo, passivo, patrimônio líquido, resultado ou compensação).'); continue; }
		const grupo = topo.find((t) => t !== c && balancete.abaixoDe(c.cod_contabil, t.cod_contabil));
		if (['P', 'A'].includes(c.tipo) && PARECE_PL.test(nome) && !/participa|investid|subscrev/.test(nome)) {
			incluir('patrimonio', `O nome é de patrimônio líquido, mas o tipo é ${NOME_TIPO[c.tipo]}.`);
		} else if (!grupo && deResultado(c)) {
			incluir('resultado', `O nome é de um grupo de resultado, mas o tipo é ${NOME_TIPO[c.tipo]}.`);
		} else if (grupo && NOME_TIPO[grupo.tipo] && grupo.tipo !== c.tipo && !(grupo.tipo === 'P' && c.tipo === 'L')
			&& !(c.tipo === 'R' && deResultado(grupo))) { // o erro é do grupo, já apontado
			incluir('grupo', `O tipo é ${NOME_TIPO[c.tipo]}, mas a conta está no grupo ${grupo.cod_contabil} ${grupo.nome}, que é ${NOME_TIPO[grupo.tipo]}.`);
		}
		const esperada = c.tipo === 'A' ? 'D' : ['P', 'L'].includes(c.tipo) ? 'C' : null;
		if (esperada && c.natureza !== esperada && !REDUTORA.test(nome)) {
			incluir('natureza', `${NOME_TIPO[c.tipo]} com natureza ${c.natureza === 'C' ? 'credora' : 'devedora'}. Se não for uma conta redutora, corrija a natureza.`);
		}
	}
	return itens;
}

/** GET /contabil_balanco — o balanço com os filtros (filial, exercicio, mes, nivel, zeradas). */
async function consultarBalanco(req, q) {
	const f = await lerFiltros(req, q);
	const [plano, posicao, antes, lancamentos, situacoes, situacoesAntes, tipo] = await Promise.all([
		balancete.planoDoBalancete({ todas: true }),
		balancete.saldosAnteriores(f.filial, f.exercicio * 100 + f.mes + 1),
		balancete.saldosAnteriores(f.filial, f.exercicio * 100 + 1),
		lancamentosPorConta(f),
		balancete.situacoesDoExercicio(f.filial, f.exercicio),
		balancete.situacoesDoExercicio(f.filial, f.exercicio - 1),
		balancete.tipoCompetencia(f.filial),
	]);
	const { secoes, totais, fora } = montar({ plano, saldos: posicao.saldos, saldosAntes: antes.saldos, lancamentos, f });
	const comSaldo = new Set([...posicao.saldos].filter(([, v]) => v !== 0).map(([conta]) => conta));
	for (const l of lancamentos) comSaldo.add(l.conta);
	const conferencia = conferirPlano(plano, comSaldo);
	// Exercício sem competência e sem nenhum valor (antes do início da contabilidade) não é provisório
	const semValores = (t) => !t.ativo && !t.passivo && !t.patrimonio_liquido && !t.fora;
	const coluna = (ano, mes, status, total) => ({
		data: dataTexto(ano, mes), provisorio: status !== 'E' && !(!status && semValores(total)), situacao: status || null, situacao_texto: balancete.textoSituacao(status),
	});
	return {
		empresa: f.empresa,
		exercicio: f.exercicio,
		mes: f.mes,
		atual: coluna(f.exercicio, f.mes, situacoes.get(f.mes), totais.saldo),
		anterior: coluna(f.exercicio - 1, 12, situacoesAntes.get(12), totais.anterior),
		tipo_competencia: tipo,
		tipo_competencia_texto: tipo === 'A' ? 'Encerramento anual da empresa' : 'Encerramento mensal da empresa',
		filtros: { nivel: f.nivel, nivel_texto: f.nivel ? `Até o ${f.nivel}º nível` : 'Todas as contas', zeradas: f.zeradas },
		total: secoes.reduce((t, s) => t + s.linhas.length, 0),
		secoes,
		totais,
		fora,
		conferencia: { total: conferencia.length, com_saldo: conferencia.filter((c) => c.com_saldo).length, itens: conferencia },
	};
}

/** GET /contabil_balanco/opcoes — empresas liberadas, empresa e competência iniciais e os níveis do plano. */
async function opcoes(req) {
	const [base, plano] = await Promise.all([balancete.opcoes(req), balancete.planoDoBalancete({ todas: true })]);
	const maior = plano.reduce((m, c) => (SECOES[c.tipo] ? Math.max(m, balancete.profundidade(c.cod_contabil) + 1) : m), 1);
	return {
		empresas: base.empresas, filial_inicial: base.filial_inicial, competencia_inicial: base.competencia_inicial, hoje: base.hoje,
		niveis: [...Array.from({ length: Math.max(0, maior - 1) }, (_, i) => ({ valor: i + 1, texto: `Até o ${i + 1}º nível` })), { valor: 0, texto: 'Todas as contas' }],
	};
}

module.exports = { lerFiltros, montar, conferirPlano, consultarBalanco, opcoes };
