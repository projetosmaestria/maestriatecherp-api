const b = require('../../financeiro/baixa/banco');

/*
 * Tipos de veículo (SAX desktop: _Shared/TipoVeiculo.pas e CadTipoVeiculos.pas; sem permissão, como no desktop).
 * Funções puras: conferência e normalização do que a tela manda. Quem lê e grava é consulta.js / gravacao.js.
 * O tipo é usado no cadastro de veículos, na previsão de viagem do orçamento (com o valor por km) e na carga de
 * cada produto por tipo de veículo.
 */

const TAMANHO_DESCRICAO = 50; // VARCHAR(50)
const MAX_VALOR_KM = 999999999.99; // DECIMAL(11,2)

const erro = (status, mensagem, detalhes) => new b.ErroBaixa(status, mensagem, detalhes);
const texto = (v) => String(v ?? '').trim();
function numero(v) {
	if (typeof v === 'number') return Number.isFinite(v) ? v : NaN;
	const s = texto(v);
	if (!s) return 0;
	const n = Number(s.includes(',') ? s.replace(/\./g, '').replace(',', '.') : s);
	return Number.isFinite(n) ? n : NaN;
}

/**
 * Tipo conferido e normalizado a partir do corpo da tela. Lança ErroBaixa(422) com todos os problemas.
 * A descrição vai em maiúsculas, como no desktop; espaços repetidos viram um só.
 * Devolve { DESCRICAO, VALOR_KM, ATIVO } (ativo ausente no corpo = S).
 */
function normalizar(d) {
	const problemas = [];
	const descricao = texto(d.descricao).replace(/\s+/g, ' ').toUpperCase();
	if (!descricao) problemas.push('Informe a descrição do tipo de veículo.');
	if (descricao.length > TAMANHO_DESCRICAO) problemas.push(`A descrição vai até ${TAMANHO_DESCRICAO} caracteres.`);
	const valorKm = numero(d.valor_km);
	if (!Number.isFinite(valorKm) || valorKm < 0 || valorKm > MAX_VALOR_KM) problemas.push('Informe um valor por km válido (zero ou mais).');
	if (problemas.length) throw erro(422, problemas.join(' '), problemas);
	const ativo = d.ativo === undefined || d.ativo === null || d.ativo === '' ? 'S' : (d.ativo === true || String(d.ativo).toUpperCase() === 'S' ? 'S' : 'N');
	return { DESCRICAO: descricao, VALOR_KM: b.r2(valorKm), ATIVO: ativo };
}

module.exports = { TAMANHO_DESCRICAO, erro, numero, normalizar };
