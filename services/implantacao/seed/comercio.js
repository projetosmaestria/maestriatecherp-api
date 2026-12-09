const { createHash, randomBytes } = require('crypto');
const fiscal = require('./transacoes');

/*
 * Dados iniciais do pacote Comércio (seção 4 de base_inicial_novos_clientes.md): o que a empresa precisa para comprar e
 * vender logo depois de cadastrada, com nomes neutros e textos como o usuário digitaria.
 *
 * Cada etapa recebe o gravador (seed/gravador.js), os dados validados do portal e o contexto `ctx` onde guarda os códigos
 * que as etapas seguintes usam. As séries e as transações padrão vêm dos moldes de seed/moldes/ (seed/transacoes.js); as regras
 * de impostos (ICMS, PIS, COFINS) ficam para o fiscal definir.
 */

const FILIAL = 1;
const hoje = () => new Date().toISOString().slice(0, 10);
const sha256 = (texto) => createHash('sha256').update(String(texto), 'utf8').digest('hex');

// [sigla, descrição]
const UNIDADES = [['UN', 'Unidade'], ['PC', 'Peça'], ['CX', 'Caixa'], ['KG', 'Quilograma'], ['G', 'Grama'], ['M', 'Metro'], ['M2', 'Metro quadrado'], ['M3', 'Metro cúbico'], ['L', 'Litro'], ['KIT', 'Kit']];
// [descrição, parcelas, dias até a 1ª, intervalo]
const FORMAS_PAGAMENTO = [['À vista', 1, 0, 0], ['30 dias', 1, 30, 30], ['30/60 dias', 2, 30, 30], ['30/60/90 dias', 3, 30, 30]];
// [nome, dinheiro, cartão, cobrança, vai para a conta Caixa]
const TIPOS_RECEBIMENTO = [['Dinheiro', 'S', 'N', 'N', true], ['PIX', 'N', 'N', 'N', false], ['Boleto', 'N', 'N', 'S', false], ['Cartão de crédito', 'N', 'S', 'N', false], ['Cartão de débito', 'N', 'S', 'N', false], ['Transferência', 'N', 'N', 'N', false]];
// [código, descrição, tipo T (titular) ou O (operacional), receita R ou despesa D, conta de movimentação A]
const PLANO = [
	['01', 'Receitas', 'T', 'R'], ['01.01', 'Receitas operacionais', 'T', 'R'], ['01.01.001', 'Venda de mercadorias', 'O', 'R'], ['01.01.002', 'Venda de serviços', 'O', 'R'],
	['01.02', 'Receitas financeiras', 'T', 'R'], ['01.02.001', 'Juros recebidos', 'O', 'R'],
	['02', 'Custos', 'T', 'D'], ['02.01', 'Custo das mercadorias', 'T', 'D'], ['02.01.001', 'Compra de mercadorias para revenda', 'O', 'D'], ['02.01.002', 'Frete sobre compras', 'O', 'D'],
	['03', 'Despesas', 'T', 'D'], ['03.01', 'Despesas administrativas', 'T', 'D'], ['03.01.001', 'Despesas administrativas em geral', 'O', 'D'], ['03.01.002', 'Despesas com pessoal', 'O', 'D'],
	['03.02', 'Despesas financeiras', 'T', 'D'], ['03.02.001', 'Tarifas bancárias', 'O', 'D'], ['03.02.002', 'Juros pagos', 'O', 'D'],
	['04', 'Impostos', 'T', 'D'], ['04.01', 'Impostos sobre vendas', 'T', 'D'], ['04.01.001', 'Impostos sobre vendas', 'O', 'D'],
];
// [descrição, cor (TColor do desktop), orçamentos, pedidos]
const STATUS = [['Em aberto', 0x00A5FF, 'S', 'S'], ['Aprovado', 0x00A000, 'S', 'S'], ['Faturado', 0x800000, 'N', 'S'], ['Cancelado', 0x0000FF, 'S', 'S']];
// [descrição, compras, vendas]
const TIPOS_PEDIDO = [['Venda', 'N', 'S'], ['Compra', 'S', 'N']];

const etapas = [
	{
		nome: 'Empresa',
		async executar({ g, dados, ctx }) {
			const e = dados.empresa;
			const end = e.endereco;
			await g.inserir('empresas', [{
				FILIAL, RAZAO_SOCIAL: e.razao_social, NOME_FANTASIA: e.nome_fantasia, NOME_REDUZ: e.nome_fantasia.slice(0, 20),
				ENDERECO: end.logradouro, NUMERO: end.numero, COMPLEMENTO: end.complemento, BAIRRO: end.bairro, CIDADE: end.cidade, ESTADO: end.uf, PAIS: 1058, CEP: end.cep,
				TELEFONE: e.telefone, SITE: e.site, EMAIL: e.email, CNPJ: e.cnpj.replace(/^(.{2})(.{3})(.{3})(.{4})(.{2})$/, '$1.$2.$3/$4-$5'), INSCRICAO: e.inscricao_estadual,
				CONTRIB: e.inscricao_estadual ? 'S' : 'N', CNAE: e.cnae, REGIME_TRIBUT: e.regime_tributario, COD_CIDADE_IBGE: end.codigo_ibge || undefined,
				DECIMAL_PROD_UNIT: 2, DECIMAL_PROD_QTDE: 2, DECIMAL_PROD_UNIT_COMPRAS: 2, DECIMAL_PROD_QTDE_COMPRAS: 2, DECIMAL_PROD_UNIT_VENDAS: 2, DECIMAL_PROD_QTDE_VENDAS: 2,
				DATA_CADASTRO: hoje(),
				// O padrão da coluna é S: o cliente só seria aceito com endereço completo e telefone fixo
				ENDERECO_CLIENTE_OBRIGATORIO: 'N',
			}]);
			ctx.filial = FILIAL;
		},
	},
	{
		nome: 'Centros de custo, setor de estoque e séries',
		async executar({ g, ctx }) {
			ctx.centroAdministrativo = await g.inserir('centro_custo', [{ NOME: 'Administrativo', ATIVO: 'S', DATA_CADASTRO: hoje() }]);
			ctx.centroComercial = await g.inserir('centro_custo', [{ NOME: 'Comercial', ATIVO: 'S', DATA_CADASTRO: hoje() }]);
			// PADRAO_VENDA e PADRAO_COMPRA gravam X/vazio, como o desktop
			ctx.setor = await g.inserir('setores', [{ FILIAL, NOME: 'Estoque', PADRAO_VENDA: 'X', PADRAO_COMPRA: 'X', ATIVO: 'S', DATA_CADASTRO: hoje(), GERAR_BI: 'S' }]);
			// PS pedido sem nota, PE/XL entradas de terceiros, NE NF-e, CE NFC-e, TR CT-e (moldes de seed/moldes/series.json)
			await g.inserir('series', fiscal.linhasSeries(FILIAL));
		},
	},
	{
		nome: 'Transações padrão (compra, venda e devoluções)',
		async executar({ g, ctx }) {
			await g.inserir('transacoes', fiscal.linhasTransacoes(FILIAL, { centroCusto: ctx.centroComercial, setor: ctx.setor }));
		},
	},
	{
		nome: 'Supervisor',
		async executar({ g, dados, ctx }) {
			const s = dados.supervisor;
			const apelido = s.apelido || s.email.split('@')[0].slice(0, 20);
			ctx.supervisor = await g.inserir('cad_vend', [{
				TIPO: 'V', NOME: s.nome.slice(0, 50), APELIDO: apelido.toUpperCase().slice(0, 20), EMAIL: s.email.slice(0, 50), SENHA: sha256(s.senha),
				ACESSO: 'S', ATIVO: 'S', SUPERVISOR: 'S', BLOQUEADO: 'N',
				// Troca a senha provisória (a do portal) no primeiro acesso
				TROCAR_SENHA: 'S',
				CIDADE: dados.empresa.endereco.cidade, ESTADO: dados.empresa.endereco.uf, DATA_CADASTRO: hoje(), DATA_CONTRAT: hoje(), OBSERVACOES: '', SETOR: ctx.setor,
			}]);
			await g.inserir('usuario_filial', [{ LIG_ID_USUARIO: ctx.supervisor, LIG_ID_FILIAL: FILIAL, PRIORIDADE: 1 }]);
		},
	},
	{
		nome: 'Cadastros de produto e unidades',
		async executar({ g }) {
			await g.inserir('cad_unid', UNIDADES.map(([sigla, descricao]) => ({ SIGLA: sigla, DESCRICAO: descricao, SIGLA_UNIDADE_TRIBUTARIA: sigla, DESCRICAO_UNIDADE_TRIBUTARIA: descricao, DATA_CADASTRO: hoje(), ATIVO: 'S' })));
			await g.inserir('cad_categ', [{ DESCRICAO: 'Geral', DATA_CADASTRO: hoje(), ATIVO: 'S' }]);
			const grupo = await g.inserir('cad_pgru', [{ NOME: 'Geral', DATA_CADASTRO: hoje(), ATIVO: 'S' }]);
			await g.inserir('subgrupos', [{ COD_GRUPO: grupo, DESCRICAO: 'Geral', DATA_CADASTRO: hoje(), ATIVO: 'S' }]);
			await g.inserir('cad_pmar', [{ DESCRICAO: 'Geral', DATA_CADASTRO: hoje(), ATIVO: 'S' }]);
			await g.inserir('tab_precos', [{ DESCRICAO: 'Varejo', PADRAO: 'S', ATIVO: 'S', DATA_CADASTRO: hoje() }]);
		},
	},
	{
		nome: 'Formas de pagamento, conta Caixa e tipos de recebimento',
		async executar({ g, ctx }) {
			const formas = [];
			for (const [descricao, parcelas, entrada, intervalo] of FORMAS_PAGAMENTO) {
				formas.push(await g.inserir('cad_fpgt', [{
					DESCRICAO: descricao, NUM_PARCELAS: parcelas, DIAS_ENTRADA: entrada, INTERVALO: intervalo, PRAZO_MEDIO: entrada + (intervalo * (parcelas - 1)) / 2,
					DESCONTO: 0, ACRESCIMO: 0, DESC_MAXIMO: 0, SITE: 'N', ATIVO: 'S', DATA_CADASTRO: hoje(),
				}]));
			}
			ctx.formas = formas;
			ctx.conta = await g.inserir('ct_mvto', [{ FILIAL, NOME: 'Caixa', TIPO_CONTA: 'C', ATIVA: 'S' }]);
			const tipos = [];
			for (const [nome, dinheiro, cartao, cobranca, noCaixa] of TIPOS_RECEBIMENTO) {
				tipos.push(await g.inserir('tip_rece', [{
					FILIAL, NOME: nome, DINHEIRO: dinheiro, CARTAO: cartao, COBRANCA: cobranca, ATIVO: 'S', INSTRUCOES_JUROS: '', CONFIGURACAO: '',
					CONTA: noCaixa ? ctx.conta : 0, MOVIMENTO_CONTA: noCaixa ? 'S' : 'N', DATA_CADASTRO: hoje(),
				}]));
			}
			ctx.tipoDinheiro = tipos[0];
			// Todo tipo de recebimento é aceito em todas as formas, sem taxa (a empresa ajusta depois)
			await g.inserir('tiporec_fpgto', formas.flatMap((forma) => tipos.map((tipo) => ({ FORMA_PGTO: forma, TIPO_REC: tipo, TAXA: 0 }))));
		},
	},
	{
		nome: 'Plano financeiro',
		async executar({ g }) {
			const codigos = new Map();
			for (const [codigo, nome, tipo, receitaDespesa] of PLANO) {
				const pai = codigo.includes('.') ? codigos.get(codigo.slice(0, codigo.lastIndexOf('.'))) : 0;
				codigos.set(codigo, await g.inserir('plano_financeiro', [{
					NOME: nome, PLANO_CONTAS: 'P', TIPO: tipo, SUPERIOR: pai || 0, COD_CONTABIL: codigo, TIPO_CONTA: 'R', RECEITA_DESPESA: receitaDespesa, TOTAL_RESULT: 'S', ATIVO: 'S', DATA_CADASTRO: hoje(),
				}]));
			}
		},
	},
	{
		nome: 'Situações e tipos de pedido',
		async executar({ g }) {
			await g.inserir('cad_status', STATUS.map(([descricao, cor, orcamentos, pedidos], i) => ({
				DESCRICAO: descricao, COR: cor, SITUACAO: 'True', ORDEM: i + 1, DATA_CADASTRO: hoje(), SITE: 'N',
				EXIBIR_EM_ORCAMENTOS: orcamentos, EXIBIR_EM_PEDIDOS: pedidos,
			})));
			await g.inserir('tipos_pedidos', TIPOS_PEDIDO.map(([tipo, compras, vendas]) => ({ TIPO: tipo, ATIVO: 1, COMPRAS: compras, VENDAS: vendas, SITE: 'N', DATA_CADASTRO: hoje() })));
		},
	},
	{
		nome: 'Cliente padrão e vínculos da empresa',
		async executar({ g, dados, ctx }) {
			const end = dados.empresa.endereco;
			const cliente = await g.inserir('cad_clie', [{
				FIS_JUR: 'F', NOME: 'Consumidor final', APELIDO: 'Consumidor final', CONTRIB: 'N', CIDADE: end.cidade, ESTADO: end.uf, PAIS: '1058', DATA_CADASTRO: hoje(),
				OBSERVACOES: '', OBS_BANCARIA: '', OBS_COMERCIAL1: '', OBS_COMERCIAL2: '', OBS_COMERCIAL3: '', OBS_PESSOAL: '', ATIVO: 'S',
			}]);
			await g.atualizar('empresas', { CLIENTE_PADRAO: cliente, CONTA_CAIXA: ctx.conta, REC_PADRAO: ctx.tipoDinheiro, SETOR_PADRAO_SEPAR_PED: ctx.setor }, 'FILIAL = ?', [FILIAL]);
			ctx.cliente = cliente;
		},
	},
	{
		nome: 'Token da API do MaestriaTech',
		async executar({ g, ctx }) {
			// O SAX Web envia ao banco o token_api que a Xkey guarda para a empresa; ele precisa existir aqui, ativo e sem restrição
			const token = `mt_${randomBytes(24).toString('hex')}`;
			const linha = {
				TOKEN: token, DESCRICAO: 'API_SAXWEB', ATIVO: 'S', PERMITIR_TODAS_EMPRESAS: 'S', PERMITIR_SEM_EMPRESAS: 'S', PERMITIR_TODAS_MARCAS: 'S',
				PERMITIR_TODOS_FORNECEDORES: 'S', PERMITIR_TODOS_SETORES: 'S', PERMITIR_TODOS_CENTROS_CUSTO: 'S', ATUALIZAR_DADOS_CLIENTE_PEDIDO: 'S',
				PRODUTO_FILA: 'DESTACADO', PEDIDO_FILA: 'TODOS', SITUACOES_PEDIDO_COMPRA: '"AI"', SITUACOES_PEDIDO_VENDA: '"AI"', IDENTIFICACAO_PRODUTO: 'CODIGO', USERNAME: '', PASSWORD: '',
			};
			// Todas as permissões por recurso (CATEGORIA_GET, PEDIDO_POST...) liberadas, as que a estrutura da base tiver
			(await g.colunas('parametro_api_sax')).forEach((coluna) => { if (/_(GET|POST|PUT|DELETE)$/.test(coluna)) linha[coluna] = 'S'; });
			await g.inserir('parametro_api_sax', [linha]);
			ctx.tokenApi = token;
		},
	},
	{
		nome: 'Parâmetros da NF-e e da NFS-e (homologação)',
		async executar({ g }) {
			// Sem certificado: o certificado e o ambiente de produção entram no assistente "Primeiros passos"
			await g.inserir('param_nfe', [{ FILIAL, AMBIENTE: 2, TIPO_DANFE: 0, ENVIAR_EMAIL: 'N' }]);
			await g.inserir('param_nfse', [{ FILIAL, AMBIENTE: 2, ENVIAR_EMAIL: 'N' }]);
		},
	},
];

module.exports = { etapas, FILIAL, UNIDADES, FORMAS_PAGAMENTO, TIPOS_RECEBIMENTO, PLANO, STATUS, TIPOS_PEDIDO, sha256 };
