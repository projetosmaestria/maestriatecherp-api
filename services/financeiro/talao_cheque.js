const b = require('./baixa/banco');

/*
 * Financeiro > Cadastros > Talões de cheques (SAX desktop: FINANCEIRO/CadCheq.pas).
 * Gera a sequência de cheques de um talão em che_emit, um registro por folha, em aberto e sem valor:
 *   - conta: qualquer conta movimento que não seja caixa, ativa, de empresa liberada ao usuário e, para quem não é
 *     supervisor, liberada a ele em Colaboradores > Contas do colaborador (conta_vendedor);
 *   - número com no mínimo 6 dígitos (zeros à esquerda), como o desktop grava;
 *   - número já cadastrado na mesma conta pode ser gravado de novo (chamado 47551), mas só com confirmação.
 * Não conhece HTTP: as regras quebradas viram ErroTalao com o tipo do problema.
 */

const LIMITE_POR_TALAO = 500;
const DIGITOS_NUMERO = 6;
const MAIOR_NUMERO = 9999999999; // NUM_CHEQUE é varchar(10)

/** Regra de negócio não atendida. tipo: 'invalido' | 'conta_indisponivel' | 'repetidos'. */
class ErroTalao extends Error {
	constructor(tipo, mensagem, detalhes = {}) {
		super(mensagem);
		this.tipo = tipo;
		this.detalhes = detalhes;
	}
}

const formatarNumero = (numero) => String(numero).padStart(DIGITOS_NUMERO, '0');
const inteiroPositivo = (valor) => (/^\d+$/.test(String(valor ?? '').trim()) ? Number(valor) : 0);

/** Confere o pedido e devolve os dados limpos. Lança ErroTalao('invalido') com a lista de todos os problemas. */
function validarPedido({ conta, primeiro, ultimo, data }) {
	const pedido = { conta: inteiroPositivo(conta), primeiro: inteiroPositivo(primeiro), ultimo: inteiroPositivo(ultimo), data: b.dataValida(data) };
	const problemas = [];
	if (!pedido.conta) problemas.push('Informe a conta.');
	if (!pedido.primeiro) problemas.push('Informe o primeiro cheque (número maior que zero).');
	if (!pedido.ultimo) problemas.push('Informe o último cheque (número maior que zero).');
	if (pedido.primeiro && pedido.ultimo) {
		const quantidade = pedido.ultimo - pedido.primeiro + 1;
		if (quantidade < 1) problemas.push('O último cheque deve ser maior ou igual ao primeiro.');
		else if (quantidade > LIMITE_POR_TALAO) problemas.push(`Cadastre no máximo ${LIMITE_POR_TALAO} cheques por vez (a sequência informada tem ${quantidade}).`);
		if (pedido.ultimo > MAIOR_NUMERO) problemas.push(`O número do cheque deve ter até ${String(MAIOR_NUMERO).length} dígitos.`);
	}
	if (data !== undefined && data !== null && data !== '' && !pedido.data) problemas.push('Informe uma data de cadastro válida.');
	if (problemas.length) throw new ErroTalao('invalido', problemas.join(' '), { erros: problemas });
	return { ...pedido, data: pedido.data || b.agora().data };
}

/**
 * Filtro das contas que o usuário pode usar. `todos`: supervisor/acesso restrito (sem conta_vendedor);
 * `condicaoFilial`: trecho " AND C.FILIAL IN (...)" das empresas liberadas.
 */
function condicaoContas({ todos, condicaoFilial = '' }) {
	return `C.TIPO_CONTA <> 'C' AND COALESCE(C.ATIVA, 'S') <> 'N'
		${todos ? '' : `AND EXISTS (SELECT 1 FROM ${b.FIN()}.conta_vendedor CV WHERE CV.CONTA = C.CODIGO AND CV.VENDEDOR = :usuario)`}
		${condicaoFilial}`;
}

const COLUNAS_CONTA = () => `C.CODIGO AS codigo, TRIM(C.NOME) AS nome, TRIM(C.BANCO) AS banco, TRIM(C.AGENCIA) AS agencia,
	TRIM(C.CONTA) AS conta_corrente, C.FILIAL AS filial, COALESCE(NULLIF(TRIM(E.NOME_FANTASIA), ''), TRIM(E.NOME_REDUZ)) AS empresa`;

/** Contas disponíveis para o modal de busca (texto: código exato, nome, banco, agência ou conta corrente). */
async function contasDisponiveis({ usuario, todos, condicaoFilial, texto = '', limite = 50, deslocamento = 0 }) {
	const busca = String(texto || '').trim();
	const filtroTexto = busca
		? `AND (C.NOME LIKE :termo OR C.BANCO LIKE :termo OR C.AGENCIA LIKE :termo OR C.CONTA LIKE :termo${/^\d+$/.test(busca) ? ' OR C.CODIGO = :codigo' : ''})`
		: '';
	const de = `FROM ${b.FIN()}.ct_mvto C LEFT JOIN ${b.PRI()}.empresas E ON E.FILIAL = C.FILIAL
		WHERE ${condicaoContas({ todos, condicaoFilial })} ${filtroTexto}`;
	const valores = { usuario: Number(usuario) || 0, termo: `%${busca}%`, codigo: Number(busca) || 0 };
	const [linhas, [contagem]] = await Promise.all([
		b.consultar(`SELECT ${COLUNAS_CONTA()} ${de} ORDER BY C.NOME LIMIT ${Number(limite) || 50} OFFSET ${Number(deslocamento) || 0}`, valores),
		b.consultar(`SELECT COUNT(*) AS total ${de}`, valores),
	]);
	return { total: Number(contagem && contagem.total) || 0, data: linhas };
}

/** Conta liberada ao usuário ou ErroTalao('conta_indisponivel'). */
async function contaDisponivel(codigo, acesso, transaction = null) {
	const [conta] = await b.consultar(`SELECT ${COLUNAS_CONTA()} FROM ${b.FIN()}.ct_mvto C LEFT JOIN ${b.PRI()}.empresas E ON E.FILIAL = C.FILIAL
		WHERE C.CODIGO = :codigo AND ${condicaoContas(acesso)}`, { codigo, usuario: Number(acesso.usuario) || 0 }, transaction);
	if (!conta) {
		throw new ErroTalao('conta_indisponivel',
			`A conta ${codigo} não foi encontrada ou não pode receber talão: ela precisa estar ativa, não ser do tipo caixa e estar liberada para você (Colaboradores > Contas do colaborador e Liberação de filial).`);
	}
	return conta;
}

/** Cheques já cadastrados na conta dentro da sequência: Map número → código (comparação numérica, como o desktop). */
async function chequesExistentes(conta, primeiro, ultimo, transaction = null) {
	const linhas = await b.consultar(`SELECT CODIGO AS codigo, CAST(NUM_CHEQUE AS UNSIGNED) AS numero FROM ${b.FIN()}.che_emit
		WHERE CONTA = :conta AND NUM_CHEQUE REGEXP '^[0-9]+$' AND CAST(NUM_CHEQUE AS UNSIGNED) BETWEEN :primeiro AND :ultimo`,
	{ conta, primeiro, ultimo }, transaction);
	const existentes = new Map();
	for (const linha of linhas) if (!existentes.has(Number(linha.numero))) existentes.set(Number(linha.numero), Number(linha.codigo));
	return existentes;
}

/** Monta a lista das folhas do talão, marcando as que já existem (codigo_existente). */
function montarFolhas(conta, { primeiro, ultimo }, existentes) {
	const folhas = [];
	for (let numero = primeiro; numero <= ultimo; numero++) {
		folhas.push({
			numero: formatarNumero(numero),
			banco: conta.banco,
			agencia: conta.agencia,
			conta_corrente: conta.conta_corrente,
			codigo_existente: existentes.get(numero) || null,
		});
	}
	return folhas;
}

/** Prévia do talão (botão "Listar cheques" do desktop). */
async function previa(dados, acesso) {
	const pedido = validarPedido(dados);
	const conta = await contaDisponivel(pedido.conta, acesso);
	const existentes = await chequesExistentes(pedido.conta, pedido.primeiro, pedido.ultimo);
	const cheques = montarFolhas(conta, pedido, existentes);
	return { conta, data: pedido.data, quantidade: cheques.length, repetidos: existentes.size, cheques };
}

/**
 * Grava o talão numa transação (tudo ou nada). Com número já cadastrado, exige `confirmarRepetidos`
 * (senão ErroTalao('repetidos') com a lista). Devolve os cheques gravados ({ codigo, numero }).
 */
async function gravar(dados, acesso, { confirmarRepetidos = false } = {}) {
	const pedido = validarPedido(dados);
	return b.emTransacao(null, async (transaction) => {
		const conta = await contaDisponivel(pedido.conta, acesso, transaction);
		const existentes = await chequesExistentes(pedido.conta, pedido.primeiro, pedido.ultimo, transaction);
		if (existentes.size && !confirmarRepetidos) {
			const numeros = [...existentes.keys()].map(formatarNumero);
			throw new ErroTalao('repetidos', `Já existem ${numeros.length} cheque(s) com estes números na conta ${conta.nome}: ${numeros.join(', ')}.`, { repetidos: numeros });
		}
		const gravados = [];
		for (const folha of montarFolhas(conta, pedido, existentes)) {
			// Como o desktop: folha em aberto, sem fornecedor, valor, vencimento, baixa nem desconto (datas no padrão da tabela)
			const codigo = await b.inserir(`INSERT INTO ${b.FIN()}.che_emit
				(FORNECEDOR, CHAVE_MVTO, CONTA_DESCONTO, VALOR, NUM_CHEQUE, CONTA, DATA_TALAO, HISTORICO, SITUACAO, USADO_CT_PAGAR)
				VALUES (0, 0, 0, 0, :numero, :conta, :data, '', 'A', 'N')`, { numero: folha.numero, conta: pedido.conta, data: pedido.data }, transaction);
			gravados.push({ codigo: Number(codigo), numero: folha.numero, repetido: !!folha.codigo_existente });
		}
		return { conta, data: pedido.data, cheques: gravados };
	});
}

module.exports = {
	LIMITE_POR_TALAO, ErroTalao, formatarNumero, validarPedido, contasDisponiveis, contaDisponivel, previa, gravar,
};
