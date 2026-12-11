const { QueryTypes } = require('sequelize');
const publico = require('../../databases/sq_publico');

/*
 * Contatos do fornecedor (publico.for_cont), como a janela "Contatos" do SAX desktop (_Shared/CONTATOSFORNECEDOR.pas),
 * aberta pelo menu de contexto da consulta de fornecedores. No SAX Web os contatos ficam no próprio cadastro (seção
 * "Contatos" do formulário, gravada com o fornecedor) e numa janela de consulta do "Mais ações".
 *
 * Permissão: 002.06 - Contatos (o desktop conferia a 002.05 - Relatórios por engano). Sem ela o formulário mostra os
 * contatos, mas não grava alteração neles.
 *
 * Estrutura: CODIGO (chave), FORNECEDOR + SEQUENCIA únicos (o desktop renumera 1, 2, 3... a cada gravação),
 * chave estrangeira para cad_forn (os contatos saem junto com o fornecedor: services/compras/fornecedor.js).
 */

const CAMPOS = { nome: ['NOME', 50], telefone: ['TELEFONE', 15], ramal: ['RAMAL', 5], fax: ['FAX', 15], celular: ['CELULAR', 15], email: ['EMAIL', 50], setor: ['SETOR', 20], observacoes: ['OBSERVACOES', 255] };
const ROTULOS = { nome: 'Nome', telefone: 'Telefone', ramal: 'Ramal', fax: 'Fax', celular: 'Celular', email: 'E-mail', setor: 'Setor', observacoes: 'Observações' };

const texto = (v) => String(v === null || v === undefined ? '' : v).trim();

/** Contatos do fornecedor, na ordem da sequência. */
async function ler(fornecedor, { transaction } = {}) {
	return publico.query(`SELECT CODIGO codigo, SEQUENCIA sequencia, ${Object.entries(CAMPOS).map(([c, [col]]) => `TRIM(${col}) ${c}`).join(', ')}
		FROM for_cont WHERE FORNECEDOR = :fornecedor ORDER BY SEQUENCIA, CODIGO`, { replacements: { fornecedor: Number(fornecedor) || 0 }, type: QueryTypes.SELECT, transaction });
}

/**
 * Lista enviada pela tela → lista normalizada; os problemas entram em `problemas` (resposta 422).
 * Devolve null quando o corpo não trouxe contatos (gravação parcial: os contatos não mudam).
 */
function validar(lista, problemas) {
	if (!Array.isArray(lista)) return null;
	return lista.map((ct, i) => {
		const item = { codigo: Number(ct && ct.codigo) || 0 };
		for (const [campo, [, max]] of Object.entries(CAMPOS)) {
			item[campo] = texto(ct && ct[campo]);
			if (item[campo].length > max) problemas.push(`${ROTULOS[campo]} do contato ${i + 1} passa de ${max} caracteres`);
		}
		if (!item.nome) problemas.push(`Informe o nome do contato ${i + 1}`);
		if (item.email && !/^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(item.email)) problemas.push(`E-mail do contato ${i + 1} inválido`);
		return item;
	});
}

/** Linha do log: os contatos como texto, para o histórico mostrar o que mudou. */
function paraLog(lista) {
	return (lista || []).map((ct) => [ct.nome, ct.setor, ct.telefone, ct.ramal ? `ramal ${ct.ramal}` : '', ct.celular, ct.fax ? `fax ${ct.fax}` : '', ct.email, ct.observacoes]
		.map(texto).filter(Boolean).join(' · ')).sort().join('; ');
}

const iguais = (a, b) => paraLog(a) === paraLog(b);

/**
 * Grava a lista (substitui os contatos do fornecedor): os que vieram com código mantêm o código, os removidos
 * saem, e a sequência é renumerada 1, 2, 3... como o desktop faz.
 */
async function gravar(fornecedor, lista, { transaction } = {}) {
	const codigo = Number(fornecedor) || 0;
	const executar = async (t) => {
		const atuais = new Set((await ler(codigo, { transaction: t })).map((c) => Number(c.codigo)));
		await publico.query('DELETE FROM for_cont WHERE FORNECEDOR = :codigo', { replacements: { codigo }, transaction: t });
		let sequencia = 0;
		for (const ct of lista) {
			sequencia += 1;
			const manter = ct.codigo && atuais.has(ct.codigo);
			await publico.query(`INSERT INTO for_cont (${manter ? 'CODIGO, ' : ''}FORNECEDOR, SEQUENCIA, ${Object.values(CAMPOS).map(([col]) => col).join(', ')}, SINCRONIZADO)
				VALUES (${manter ? ':id, ' : ''}:codigo, :sequencia, ${Object.keys(CAMPOS).map((c) => `:${c}`).join(', ')}, 0)`,
			{ replacements: { ...ct, id: ct.codigo, codigo, sequencia }, transaction: t });
		}
	};
	return transaction ? executar(transaction) : publico.transaction(executar);
}

module.exports = { ler, validar, gravar, paraLog, iguais, ROTULOS };
