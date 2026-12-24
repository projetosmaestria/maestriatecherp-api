/*
 * Faixa aceita no vencimento de um título (chamado 52527): ano de 2020 a 2099, a mesma do SAX desktop
 * (DataVencimentoValida, em Funcoes.pas). Um vencimento digitado com o ano errado (21/02/0027) gerava juros de 2.000 anos
 * no boleto. Vale para título novo ou com o vencimento alterado: título antigo cujo vencimento não mudou continua podendo
 * ser gravado, por isso `erro` recebe também o que já está no banco.
 */
const ANO_MINIMO = 2020;
const ANO_MAXIMO = 2099;

/** AAAA-MM-DD de uma data do banco ou da tela ('' quando não há data; '0000-00-00' é o vazio do desktop). */
function iso(v) {
	if (v instanceof Date) return Number.isNaN(v.getTime()) ? '' : v.toISOString().slice(0, 10);
	const t = String(v ?? '').trim().slice(0, 10);
	return /^\d{4}-\d{2}-\d{2}$/.test(t) && t !== '0000-00-00' ? t : '';
}

/** true quando o ano está na faixa aceita. Só confere o ano: data vazia ou inexistente é conferida por quem chama. */
function anoAceito(v) {
	const ano = Number(iso(v).slice(0, 4));
	return ano >= ANO_MINIMO && ano <= ANO_MAXIMO;
}

/**
 * Mensagem do vencimento fora da faixa, ou '' quando está certo. `gravados`: vencimento (ou lista) que já está no banco;
 * igual a um deles, passa. Vencimento vazio devolve '' (a obrigatoriedade é de cada tela).
 */
function erro(v, gravados = []) {
	const data = iso(v);
	if (!data || anoAceito(data)) return '';
	if ([].concat(gravados ?? []).some((g) => iso(g) === data)) return '';
	return `O vencimento ${data.split('-').reverse().join('/')} é inválido: o ano deve ser de ${ANO_MINIMO} a ${ANO_MAXIMO}.`;
}

module.exports = { ANO_MINIMO, ANO_MAXIMO, anoAceito, erro };
