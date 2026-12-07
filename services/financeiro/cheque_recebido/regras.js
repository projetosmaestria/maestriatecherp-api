const b = require('../baixa/banco');

/*
 * Regras de Financeiro > Recebimentos > Cheques recebidos (SAX desktop: FINANCEIRO/CHEQUES.pas, CADCHEQUES.pas e
 * DevolucaoCheque.pas). Situações de financeiro.cheques, alíneas de devolução e o que cada situação permite fazer.
 * Funções puras: a mesma conferência vale para a API (que recusa) e para a tela (que mostra o motivo antes de tentar).
 */

const SITUACOES = {
	C: 'Em carteira', X: 'Em caixa', D: 'Depositado', P: 'Usado em pagamento', T: 'Descontado', S: 'Substituído',
};

/** Alíneas de devolução (lista do DevolucaoCheque.dfm). A 00 só vale para o cheque em carteira (trocar/substituir). */
const ALINEAS = [
	[11, 'Cheque sem fundo (1ª apresentação)'], [12, 'Cheque sem fundo (2ª apresentação)'], [13, 'Conta encerrada'],
	[14, 'Prática espúria'], [20, 'Cheque sustado ou revogado em virtude de roubo, furto ou extravio de folhas em branco'],
	[21, 'Contra ordem escrita do emitente'], [22, 'Divergência ou insuficiência de assinatura'],
	[23, 'Cheque emitido por entidade ou órgão público federal em desacordo com o Art. 74 do Decreto-lei 200/67'],
	[24, 'Bloqueio judicial ou determinação do Banco Central do Brasil'], [25, 'Cancelamento do talonário pelo banco sacado'],
	[26, 'Inoperância temporária de transporte'], [27, 'Feriado municipal não previsto'], [28, 'Cheque sustado com boletim de ocorrência'],
	[29, 'Cheque bloqueado na agência'], [30, 'Furto ou roubo de malote'], [31, 'Erro formal'],
	[32, 'Ausência ou irregularidade do carimbo de compensação'], [33, 'Divergência de endosso'],
	[34, 'Cheque apresentado por estabelecimento bancário que não o indicado no cruzamento em preto, sem endosso-mandato'],
	[35, 'Cheque fraudado, emitido sem prévio controle ou responsabilidade do estabelecimento bancário, ou com adulteração da praça sacada'],
	[39, 'Imagem fora do padrão'], [41, 'Cheque apresentado no banco que não o sacado'], [42, 'Cheque não compensável na sessão em que foi apresentado'],
	[43, 'Cheque não passível de reapresentação (devolvido pelos motivos 12, 13, 14, 20, 21, 22, 23, 24, 31 e 34)'], [44, 'Cheque prescrito'],
	[45, 'Cheque emitido por entidade obrigada a movimentar recursos do Tesouro Nacional'], [46, 'Documento não compensável'],
	[48, 'Preenchimento incorreto'], [49, 'Remessa nula'], [70, 'Cheque sustado ou revogado provisoriamente'],
].map(([codigo, descricao]) => ({ codigo, descricao }));
const ALINEA = new Map(ALINEAS.map((a) => [a.codigo, a.descricao]));
const ALINEA_TROCA = { codigo: 0, descricao: 'Trocar / substituir (cheque em carteira)' };

/** Alíneas em que o cheque não pode ser reapresentado: a devolução exige gerar o recebimento substituto (desktop). */
const ALINEAS_SUBSTITUTO_OBRIGATORIO = [0, 12, 13, 14, 20, 21, 22, 23, 24, 39];

const textoAlinea = (codigo) => (Number(codigo) > 0 ? `${String(codigo).padStart(2, '0')} - ${ALINEA.get(Number(codigo)) || 'Alínea não cadastrada'}` : '');

/** Erro de regra do cheque (mesma forma do erro da baixa, para o controller responder igual). */
const erro = (status, mensagem, detalhes) => new b.ErroBaixa(status, mensagem, detalhes);

// Situações aceitas na exportação para o RGBsys: em carteira, em caixa e descontado
const SITUACOES_RGBSYS = ['C', 'X', 'T'];

/*
 * O que a situação do cheque permite. `c`: cheque como o serviço lê (situacao, origem 'R' baixa de recebimento /
 * 'D' cheque de entrada de um desconto / '', cod_caixa, caixa { situacao, operador }, cod_troca, chave_mvto,
 * receb_subst, pgto_subst, desconto { codigo, situacao } ativo, desconto_cancelado { codigo, situacao }) e `usuario` (código de quem pede). Cada ação: { pode, motivo }.
 */
function acoes(c, usuario) {
	const sim = { pode: true, motivo: '' };
	const nao = (motivo) => ({ pode: false, motivo });
	const caixaDoUsuario = c.caixa && c.caixa.situacao === 'A' && Number(c.caixa.operador) === Number(usuario);

	const alterar = c.situacao === 'S' ? nao('Não é possível alterar um cheque substituído: desfaça a substituição antes.') : sim;
	const excluir = (() => {
		if (!['C', 'X'].includes(c.situacao)) return nao('Não é possível excluir um cheque recebido que não esteja em carteira ou em caixa.');
		if (c.origem === 'R') return nao('Não é possível excluir um cheque recebido na baixa de um recebimento: estorne a baixa do recebimento.');
		if (c.origem === 'D') return nao('Não é possível excluir um cheque recebido num desconto de cheques: estorne o desconto.');
		if (Number(c.receb_subst) > 0 || Number(c.pgto_subst) > 0) return nao('Este cheque tem título substituto da devolução: desfaça a substituição antes de excluir.');
		if (c.situacao === 'X' && !(c.caixa && c.caixa.situacao === 'A')) return nao('O caixa deste cheque não está mais aberto: o cheque não pode ser excluído.');
		return sim;
	})();
	const devolver = (() => {
		if (c.situacao === 'X') return nao('Não é possível devolver um cheque em caixa.');
		if (c.situacao === 'S') return nao('Este cheque já foi devolvido e substituído.');
		if (c.situacao === 'T') return nao('Cheque descontado: use "Cancelar desconto / efetuar devolução".');
		if (c.situacao === 'D' && !(Number(c.chave_mvto) > 0)) return nao('O depósito deste cheque ainda não foi efetuado.');
		return sim;
	})();
	const desfazer = (() => {
		if (!(Number(c.receb_subst) > 0 || Number(c.pgto_subst) > 0)) return nao('Este cheque não tem recebimento nem pagamento substituto.');
		if (!['S', 'C'].includes(c.situacao)) return nao('Este cheque já teve a situação alterada depois da devolução.');
		return sim;
	})();
	const trocar = (() => {
		if (c.origem === 'R') return nao('Não é possível trocar um cheque recebido na baixa de um recebimento.');
		if (Number(c.cod_troca) > 0) return nao('Este cheque já foi trocado.');
		if (c.situacao !== 'X') return nao('Só é possível trocar cheques que estejam no caixa.');
		if (!caixaDoUsuario) return nao('O cheque precisa estar no seu caixa aberto para ser trocado.');
		return sim;
	})();
	// Cancelar desconto / efetuar devolução (CancelarDescCheque.pas): só o cheque descontado num desconto já efetuado
	const cancelarDesconto = (() => {
		if (c.situacao !== 'T') return nao('Este cheque não está descontado.');
		if (!c.desconto) return nao('Não foi encontrado o desconto deste cheque.');
		if (c.desconto.situacao !== 'D') return nao(`Este cheque está no desconto ${c.desconto.codigo}, ainda não efetuado: para cancelar, basta tirá-lo do desconto.`);
		return sim;
	})();
	// Estornar cancelamento de desconto (CHEQUES.pas): cheque devolvido do desconto, sem substituto e ainda em carteira
	const estornarCancelamento = (() => {
		if (!c.desconto_cancelado) return nao('Este cheque não teve o desconto cancelado.');
		if (c.situacao === 'S' || Number(c.receb_subst) > 0 || Number(c.pgto_subst) > 0) return nao('Este cheque tem título substituto da devolução: use "Desfazer substituição" antes de estornar o cancelamento do desconto.');
		if (c.situacao !== 'C') return nao('O cheque já saiu da carteira depois do cancelamento do desconto: desfaça esse movimento antes.');
		if (c.desconto_cancelado.situacao !== 'D') return nao(`O desconto ${c.desconto_cancelado.codigo} deste cheque não está mais efetuado.`);
		return sim;
	})();
	// Exportação - Layout RGBsys (u_LayoutChequesRGBsys.pas): só os cheques que ainda estão com a empresa ou descontados
	const exportarRgbsys = SITUACOES_RGBSYS.includes(c.situacao) ? sim
		: nao(`Só os cheques em carteira, em caixa ou descontados vão para o RGBsys (este está ${String(SITUACOES[c.situacao] || c.situacao).toLowerCase()}).`);
	return {
		alterar, excluir, devolver, desfazer, trocar, origem_destino: sim, cancelar_desconto: cancelarDesconto, estornar_cancelamento: estornarCancelamento,
		exportar_rgbsys: exportarRgbsys,
	};
}

/**
 * Campos que a alteração aceita (btnAlterarClick do desktop): fora de carteira o valor fica como está; cheque da baixa
 * de recebimento não muda origem, cliente e valor; cheque de entrada de desconto não muda vencimento e valor; cheque
 * no caixa não muda caixa, cliente e valor.
 */
function camposAlteraveis(c) {
	const campos = new Set(['cliente', 'banco', 'agencia', 'conta', 'numero', 'valor', 'vencimento', 'emitente', 'historico', 'conta_origem', 'filial']);
	if (c.situacao !== 'C') campos.delete('valor');
	if (c.origem === 'R') ['conta_origem', 'cliente', 'valor'].forEach((k) => campos.delete(k));
	if (c.origem === 'D') ['vencimento', 'valor'].forEach((k) => campos.delete(k));
	if (Number(c.cod_caixa) > 0) ['conta_origem', 'cliente', 'valor'].forEach((k) => campos.delete(k));
	if (c.situacao === 'S') return [];
	return [...campos];
}

/**
 * Opções da devolução (FormShow do DevolucaoCheque): em carteira, alínea 00 e o recebimento substituto obrigatório;
 * depositado, o depósito é estornado (débito na conta ou exclusão do lançamento); usado em pagamento, o pagamento
 * substituto ao fornecedor já vem marcado. Com alínea que não permite reapresentar, o recebimento é obrigatório.
 */
function opcoesDevolucao(c, alinea) {
	return {
		alinea_troca: c.situacao === 'C',
		estorno: c.situacao === 'D',
		pagamento: c.situacao === 'P',
		recebimento_obrigatorio: c.situacao === 'C' || ALINEAS_SUBSTITUTO_OBRIGATORIO.includes(Number(alinea)),
	};
}

/** Banco no formato do desktop (000-0): 3 dígitos do banco e o dígito; aceita "001" (dígito calculado), "0019" ou "001-9". */
function normalizarBanco(v) {
	const d = String(v ?? '').replace(/\D/g, '');
	if (d.length < 3) return '';
	return `${d.slice(0, 3)}-${d.slice(3, 4) || digitoBanco(d.slice(0, 3))}`;
}

/**
 * Leitura do CMC7 (leitor de cheques, começa com "<"), como o desktop: banco (3 dígitos), agência (4), número (6) e
 * conta (8 dígitos finais do terceiro bloco, sem zeros à esquerda). Devolve null se não for um CMC7 válido.
 */
function lerCmc7(texto) {
	// <BBBAAAAD<CCCNNNNNNT>DKKKKKKKKKKD: banco, agência, dígito, compensação, número, tipificação, dígito, conta (10), dígito
	const d = String(texto || '').replace(/[^0-9]/g, '');
	if (d.length < 30) return null;
	const banco = d.slice(0, 3);
	return { banco: `${banco}-${digitoBanco(banco)}`, agencia: d.slice(3, 7), numero: d.slice(11, 17), conta: String(Number(d.slice(21, 29))) };
}

/** Dígito do banco por módulo 11 (pesos 4, 3, 2 da esquerda para a direita), como o desktop. */
function digitoBanco(banco) {
	const soma = String(banco).split('').reduce((s, n, i) => s + Number(n) * [4, 3, 2][i], 0);
	const resto = 11 - (soma % 11);
	return resto >= 10 ? (resto === 10 ? 'X' : '0') : String(resto);
}

module.exports = {
	SITUACOES, SITUACOES_RGBSYS, ALINEAS, ALINEA, ALINEA_TROCA, ALINEAS_SUBSTITUTO_OBRIGATORIO, textoAlinea, erro, acoes, camposAlteraveis, opcoesDevolucao,
	normalizarBanco, lerCmc7,
};
