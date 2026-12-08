/*
 * Regras puras do controle de férias (u_cadastroFerias.pas e uFolhaFerias.pas do desktop), sem banco: datas do
 * período aquisitivo, data limite, dias de gozo e de abono, situação e o que o cadastro precisa conferir.
 *
 * Datas sempre em texto 'AAAA-MM-DD' (contas em UTC, sem fuso). Vazio = '' (gravado como '0000-00-00').
 *
 * Regras do desktop mantidas:
 *   - fim do período aquisitivo = início + 12 meses - 1 dia; data limite = início + 23 meses ("1 ano e 11 meses");
 *   - gozo e gozo + abono até 30 dias; o gozo não começa de quinta a domingo (CLT art. 134 § 3º).
 * Correções (ver docs/ferias/01_levantamento.md):
 *   - dias contados com o primeiro e o último dia (01 a 30 = 30 dias; o desktop contava 29), como o aviso de
 *     férias do desktop, que dá o retorno no dia seguinte ao fim;
 *   - a data limite é gravada (o desktop gravava em branco ao salvar o cadastro);
 *   - situação pelo total do período aquisitivo (gozo + abono de todos os lançamentos do período): 30 dias = Total.
 */

const DIAS_FERIAS = 30;
const MESES_AQUISITIVO = 12;
const MESES_LIMITE = 23;
const VAZIA = '0000-00-00';

const SITUACOES = { A: 'Aberto', P: 'Parcial', T: 'Total' };
const textoSituacao = (s) => SITUACOES[s] || SITUACOES.A;

const DIAS_SEMANA = ['domingo', 'segunda-feira', 'terça-feira', 'quarta-feira', 'quinta-feira', 'sexta-feira', 'sábado'];
/** Quinta (4), sexta (5), sábado (6) e domingo (0): o gozo não pode começar (como o desktop). */
const INICIO_PROIBIDO = new Set([4, 5, 6, 0]);

const doisDigitos = (v) => String(v).padStart(2, '0');
const paraTexto = (d) => `${d.getUTCFullYear()}-${doisDigitos(d.getUTCMonth() + 1)}-${doisDigitos(d.getUTCDate())}`;

/** 'AAAA-MM-DD' (ou 'DD/MM/AAAA') válida; '' quando vazia, zerada ou inválida. */
function data(v) {
	if (v === null || v === undefined) return '';
	let t = String(v).trim().slice(0, 10);
	const br = t.match(/^(\d{2})\/(\d{2})\/(\d{4})$/);
	if (br) t = `${br[3]}-${br[2]}-${br[1]}`;
	const m = t.match(/^(\d{4})-(\d{2})-(\d{2})$/);
	if (!m || Number(m[1]) < 1901) return '';
	const d = new Date(Date.UTC(Number(m[1]), Number(m[2]) - 1, Number(m[3])));
	return paraTexto(d) === t ? t : '';
}

const utc = (t) => {
	const [a, m, d] = t.split('-').map(Number);
	return new Date(Date.UTC(a, m - 1, d));
};

/** Soma meses como o IncMonth do Delphi: 31/01 + 1 mês = 28 ou 29/02. */
function somarMeses(t, meses) {
	if (!t) return '';
	const [a, m, d] = t.split('-').map(Number);
	const alvo = new Date(Date.UTC(a, m - 1 + meses, 1));
	const ultimo = new Date(Date.UTC(alvo.getUTCFullYear(), alvo.getUTCMonth() + 1, 0)).getUTCDate();
	alvo.setUTCDate(Math.min(d, ultimo));
	return paraTexto(alvo);
}

function somarDias(t, dias) {
	if (!t) return '';
	const d = utc(t);
	d.setUTCDate(d.getUTCDate() + dias);
	return paraTexto(d);
}

/** Dias de inicio a fim contando os dois (0 quando falta uma das datas ou o fim é antes do início). */
function diasEntre(inicio, fim) {
	if (!inicio || !fim || fim < inicio) return 0;
	return Math.round((utc(fim) - utc(inicio)) / 86400000) + 1;
}

/** Dias de atraso: quantos dias a data limite já passou (0 quando não passou). */
function diasAtraso(limite, hoje) {
	if (!limite || !hoje || limite >= hoje) return 0;
	return diasEntre(limite, hoje) - 1;
}

const diaSemana = (t) => utc(t).getUTCDay();
const fimAquisitivo = (inicio) => (inicio ? somarDias(somarMeses(inicio, MESES_AQUISITIVO), -1) : '');
const dataLimite = (inicio) => (inicio ? somarMeses(inicio, MESES_LIMITE) : '');

/** Situação pelo total de dias usados no período aquisitivo (gozo + abono). */
function situacao(diasUsados) {
	if (diasUsados >= DIAS_FERIAS) return 'T';
	return diasUsados > 0 ? 'P' : 'A';
}

/** Próximo período aquisitivo (o "Deseja cadastrar novo período aquisitivo?" do desktop, com a data limite certa). */
function proximoPeriodo(inicioAtual) {
	const inicial = somarMeses(inicioAtual, MESES_AQUISITIVO);
	return { inicial, final: fimAquisitivo(inicial), limite: dataLimite(inicial) };
}

const inteiro = (v) => Math.max(parseInt(v, 10) || 0, 0);

/** Dados do cadastro normalizados; o fim do período aquisitivo vazio vem calculado do início. */
function normalizar(e = {}) {
	const aquisicaoInicial = data(e.aquisicao_inicial);
	const d = {
		colaborador: inteiro(e.colaborador),
		aquisicao_inicial: aquisicaoInicial,
		aquisicao_final: data(e.aquisicao_final) || fimAquisitivo(aquisicaoInicial),
		ferias_inicial: data(e.ferias_inicial),
		ferias_final: data(e.ferias_final),
		abono_inicial: data(e.abono_inicial),
		abono_final: data(e.abono_final),
		proximo_periodo: e.proximo_periodo === true || e.proximo_periodo === 'S' || e.proximo_periodo === '1',
	};
	d.data_limite = dataLimite(d.aquisicao_inicial);
	d.dias_ferias = diasEntre(d.ferias_inicial, d.ferias_final);
	d.dias_abono = diasEntre(d.abono_inicial, d.abono_final);
	return d;
}

const br = (t) => (t ? t.split('-').reverse().join('/') : '');

/** Período (de/até) conferido; devolve o erro ou ''. */
function conferirPeriodo(inicio, fim, nome) {
	if (!inicio && !fim) return '';
	if (!inicio || !fim) return `Informe o início e o fim do ${nome} (ou deixe os dois em branco).`;
	if (fim < inicio) return `O fim do ${nome} (${br(fim)}) é antes do início (${br(inicio)}).`;
	return '';
}

/** Conferências que não dependem do banco; devolve a lista de erros. */
function validar(d) {
	const erros = [];
	if (!d.colaborador) erros.push('Escolha o colaborador.');
	if (!d.aquisicao_inicial) erros.push('Informe o início do período aquisitivo.');
	else if (d.aquisicao_final < d.aquisicao_inicial) erros.push('O fim do período aquisitivo é antes do início.');

	const gozo = conferirPeriodo(d.ferias_inicial, d.ferias_final, 'período de gozo');
	const abono = conferirPeriodo(d.abono_inicial, d.abono_final, 'abono pecuniário');
	if (gozo) erros.push(gozo);
	if (abono) erros.push(abono);
	if (!gozo && d.ferias_inicial) {
		if (INICIO_PROIBIDO.has(diaSemana(d.ferias_inicial))) {
			erros.push(`O gozo não pode começar numa ${DIAS_SEMANA[diaSemana(d.ferias_inicial)]} (${br(d.ferias_inicial)}): o início não pode ser de quinta a domingo.`);
		}
		if (d.dias_ferias > DIAS_FERIAS) erros.push(`O período de gozo tem ${d.dias_ferias} dias; o máximo é ${DIAS_FERIAS}.`);
	}
	if (!abono && d.abono_inicial && !d.ferias_inicial) erros.push('O abono pecuniário precisa do período de gozo.');
	if (!gozo && !abono && d.dias_ferias + d.dias_abono > DIAS_FERIAS) {
		erros.push(`Gozo (${d.dias_ferias}) + abono (${d.dias_abono}) somam ${d.dias_ferias + d.dias_abono} dias; o máximo é ${DIAS_FERIAS}.`);
	}
	if (!gozo && !abono && d.ferias_inicial && d.abono_inicial && d.abono_inicial <= d.ferias_final && d.abono_final >= d.ferias_inicial) {
		erros.push('O abono pecuniário não pode cair dentro do período de gozo.');
	}
	return erros;
}

module.exports = {
	DIAS_FERIAS, MESES_AQUISITIVO, MESES_LIMITE, VAZIA, SITUACOES, INICIO_PROIBIDO,
	textoSituacao, data, somarMeses, somarDias, diasEntre, diasAtraso, diaSemana, fimAquisitivo, dataLimite, situacao,
	proximoPeriodo, normalizar, validar, br,
};
