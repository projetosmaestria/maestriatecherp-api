/*
 * CPF e CNPJ: limpeza, validação dos dígitos verificadores e formatação.
 *
 * O CNPJ aceita o formato alfanumérico da Receita (vigente desde julho de 2026): as 12 primeiras posições
 * podem ter letras (A-Z) e números, e os 2 dígitos verificadores são sempre numéricos. No cálculo, cada
 * caractere vale o código ASCII menos 48 (números continuam valendo o próprio número).
 *
 *   documentos.limpar(' 12.ABC.345/01DE-35 ')   '12ABC34501DE35'
 *   documentos.cpfValido('52998224725')          true
 *   documentos.cnpjValido('12ABC34501DE35')      true
 *   documentos.valido('529.982.247-25')          true (CPF ou CNPJ, pelo tamanho)
 *   documentos.formatar('11222333000181')        '11.222.333/0001-81'
 */

/** Só letras e números, em maiúsculas. */
const limpar = (valor) => String(valor ?? '').toUpperCase().replace(/[^0-9A-Z]/g, '');

function cpfValido(valor) {
	const cpf = limpar(valor);
	if (!/^\d{11}$/.test(cpf) || /^(\d)\1+$/.test(cpf)) return false;
	const dv = (n) => {
		let soma = 0;
		for (let i = 0; i < n; i++) soma += Number(cpf[i]) * (n + 1 - i);
		const resto = (soma * 10) % 11;
		return resto === 10 ? 0 : resto;
	};
	return dv(9) === Number(cpf[9]) && dv(10) === Number(cpf[10]);
}

function cnpjValido(valor) {
	const cnpj = limpar(valor);
	if (!/^[0-9A-Z]{12}\d{2}$/.test(cnpj) || /^(\d)\1+$/.test(cnpj)) return false;
	const dv = (n) => {
		const pesos = n === 12 ? [5, 4, 3, 2, 9, 8, 7, 6, 5, 4, 3, 2] : [6, 5, 4, 3, 2, 9, 8, 7, 6, 5, 4, 3, 2];
		const soma = pesos.reduce((total, peso, i) => total + (cnpj.charCodeAt(i) - 48) * peso, 0);
		const resto = soma % 11;
		return resto < 2 ? 0 : 11 - resto;
	};
	return dv(12) === Number(cnpj[12]) && dv(13) === Number(cnpj[13]);
}

/** CPF (11 números) ou CNPJ (14 caracteres), pelo tamanho. */
function valido(valor) {
	const doc = limpar(valor);
	return doc.length === 11 ? cpfValido(doc) : cnpjValido(doc);
}

/** CPF 000.000.000-00 ou CNPJ 00.000.000/0000-00; outro tamanho volta só limpo. */
function formatar(valor) {
	const doc = limpar(valor);
	if (doc.length === 11) return doc.replace(/^(\d{3})(\d{3})(\d{3})(\d{2})$/, '$1.$2.$3-$4');
	if (doc.length === 14) return doc.replace(/^(.{2})(.{3})(.{3})(.{4})(.{2})$/, '$1.$2.$3/$4-$5');
	return doc;
}

module.exports = { limpar, cpfValido, cnpjValido, valido, formatar };
