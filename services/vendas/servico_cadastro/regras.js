const b = require('../../financeiro/baixa/banco');
const { porCodigo, PADRAO } = require('./classificacoes');

/*
 * Cadastro de serviços (SAX desktop: _Shared/Servicos.pas e CadServicos.pas, tabela publico.cad_serv). Funções puras:
 * conferência do que a tela manda e o texto do histórico.
 *
 * Diferenças de propósito em relação ao desktop:
 *   - os valores vão como parâmetros (o desktop montava o SQL com o texto: uma aspa na descrição quebrava a gravação);
 *   - a descrição fica como o usuário digitou (o desktop passava para maiúsculas; o mini-cadastro web já mantinha);
 *   - a descrição repetida só é recusada quando ela muda (há bancos com centenas de repetidas: alterar outro campo
 *     delas precisa continuar possível);
 *   - na oficina (empresa SISTEMA = 'O') modelo e marca são conferidos de verdade (o desktop conferia o modelo duas
 *     vezes e nunca a marca); a marca é a do modelo, como na busca de modelos do desktop.
 */

const LIMITES = { descricao: 255, outro: 20, valor: 99999999.99, custo: 999999999, garantia: 999 };
const erro = (status, mensagem, detalhes) => new b.ErroBaixa(status, mensagem, detalhes);

// Tabela em latin1: troca a pontuação tipográfica comum e o que não couber vira "?"
const TROCAS_LATIN1 = { '—': '-', '–': '-', '‘': "'", '’': "'", '“': '"', '”': '"', '…': '...', '•': '-', ' ': ' ' };
const paraLatin1 = (t) => String(t ?? '').replace(/[^\x00-\xff]/gu, (c) => TROCAS_LATIN1[c] ?? '?');
const inteiro = (v) => (/^\d+$/.test(String(v ?? '').trim()) ? parseInt(v, 10) : (typeof v === 'number' && Number.isInteger(v) && v >= 0 ? v : NaN));
/** Número em formato da tela ("1.234,56") ou JS. NaN se inválido; vazio = 0. */
function numero(v) {
	if (v === null || v === undefined || v === '') return 0;
	if (typeof v === 'number') return v;
	const t = String(v).trim();
	return Number(t.includes(',') ? t.replace(/\./g, '').replace(',', '.') : t);
}
const r = (v, casas) => Math.round(v * 10 ** casas) / 10 ** casas;

/**
 * Confere o corpo e devolve as colunas de cad_serv. `atual` = serviço gravado (formato de consulta.basico): campo que
 * não vem no corpo fica como está (o PUT parcial do mini-cadastro da venda continua valendo). `oficina` = exige
 * modelo (e a marca dele). Lança ErroBaixa(422) com a lista de problemas.
 */
function normalizar(corpo = {}, atual = null, { oficina = false } = {}) {
	const tem = (k) => Object.prototype.hasOwnProperty.call(corpo, k) && corpo[k] !== undefined;
	const valor = (k, padrao) => (tem(k) ? corpo[k] : padrao);
	const problemas = [];

	const descricao = paraLatin1(tem('descricao') ? corpo.descricao : valor('aplicacao', atual ? atual.descricao : '')).replace(/\s+/g, ' ').trim();
	if (!descricao) problemas.push('Informe a descrição do serviço.');
	else if (descricao.length > LIMITES.descricao) problemas.push(`A descrição vai até ${LIMITES.descricao} caracteres.`);

	const grupo = inteiro(valor('grupo', atual ? atual.grupo : 0));
	if (!(grupo > 0)) problemas.push('Escolha o grupo do serviço.');
	const modelo = inteiro(valor('modelo', atual ? atual.modelo : 0) || 0);
	const marca = inteiro(valor('marca', atual ? atual.marca : 0) || 0);
	if (Number.isNaN(modelo) || Number.isNaN(marca)) problemas.push('Modelo ou marca inválido.');
	else if (oficina && !modelo) problemas.push('Escolha o modelo (obrigatório nesta empresa, que é uma oficina).');
	const tipo = inteiro(valor('tipo_servico', atual ? atual.tipo_servico : 0) || 0);
	if (Number.isNaN(tipo)) problemas.push('Tipo de serviço inválido.');

	const preco = numero(valor('valor', atual ? atual.valor : 0));
	if (!Number.isFinite(preco) || preco < 0 || preco > LIMITES.valor) problemas.push('Preço de venda: informe um valor de 0 a 99.999.999,99.');
	const custoMedio = numero(valor('custo_medio', atual ? atual.custo_medio : 0));
	const ultimoCusto = numero(valor('ultimo_custo', atual ? atual.ultimo_custo : 0));
	if (!Number.isFinite(custoMedio) || custoMedio < 0 || custoMedio > LIMITES.custo) problemas.push('Custo médio: informe um valor igual ou maior que zero.');
	if (!Number.isFinite(ultimoCusto) || ultimoCusto < 0 || ultimoCusto > LIMITES.custo) problemas.push('Último custo: informe um valor igual ou maior que zero.');

	const garantia = inteiro(valor('garantia', atual ? atual.garantia : 0) || 0);
	if (Number.isNaN(garantia) || garantia > LIMITES.garantia) problemas.push(`Garantia: informe os meses (número inteiro de 0 a ${LIMITES.garantia}).`);

	const outro = paraLatin1(tem('outro_codigo') ? corpo.outro_codigo : (atual ? atual.outro_codigo : '')).trim();
	if (outro.length > LIMITES.outro) problemas.push(`Outro código: até ${LIMITES.outro} caracteres.`);

	const classificacao = String(valor('classificacao', atual ? atual.classificacao : PADRAO) || PADRAO).trim().slice(0, 4).padStart(4, '0');
	if (!porCodigo.has(classificacao)) problemas.push(`Classificação do item de documento fiscal ${classificacao}: escolha uma da lista.`);

	const ativoBruto = valor('ativo', atual ? atual.ativo : 'S');
	const ativo = String(ativoBruto).toUpperCase() === 'N' || ativoBruto === false ? 'N' : 'S';

	if (problemas.length) throw erro(422, problemas.length === 1 ? problemas[0] : 'Revise o serviço.', problemas);
	return {
		APLICACAO: descricao, GRUPO: grupo, MODELO: modelo, MARCA: marca, TIPO_SERV: tipo, VALOR: r(preco, 2), CUSTO_MEDIO: r(custoMedio, 7),
		ULT_CUSTO: r(ultimoCusto, 7), GARANTIA: garantia, ATIVO: ativo, OUTRO_COD: outro, CODIGO_ITEM_DOCUMENTO_FISCAL: classificacao,
	};
}

/* ------------------------------------------------------------------ histórico */

const ROTULOS = {
	descricao: 'Descrição', grupo: 'Grupo', tipo_servico: 'Tipo de serviço', modelo: 'Modelo', marca: 'Marca', valor: 'Preço de venda',
	custo_medio: 'Custo médio', ultimo_custo: 'Último custo', garantia: 'Garantia (meses)', situacao: 'Situação', outro_codigo: 'Outro código',
	classificacao: 'Classificação do item (modelos 21 e 22)',
};

const moeda = (v, casas = 2) => (Number(v) || 0).toLocaleString('pt-BR', { minimumFractionDigits: 2, maximumFractionDigits: casas });
const rotulo = (codigo, nome) => (Number(codigo) ? `${codigo} - ${nome || '?'}` : '');

/** Serviço no formato do histórico (rótulos da tela). */
function paraLog(s) {
	if (!s) return null;
	return {
		descricao: s.descricao || '', grupo: rotulo(s.grupo, s.grupo_nome), tipo_servico: rotulo(s.tipo_servico, s.tipo_servico_nome),
		modelo: rotulo(s.modelo, s.modelo_nome), marca: rotulo(s.marca, s.marca_nome), valor: moeda(s.valor), custo_medio: moeda(s.custo_medio, 7),
		ultimo_custo: moeda(s.ultimo_custo, 7), garantia: String(Number(s.garantia) || 0), situacao: s.ativo === 'N' ? 'Inativo' : 'Ativo',
		outro_codigo: s.outro_codigo || '', classificacao: `${s.classificacao} - ${porCodigo.get(s.classificacao) || ''}`,
	};
}

module.exports = { LIMITES, erro, normalizar, numero, paraLatin1, ROTULOS, paraLog };
