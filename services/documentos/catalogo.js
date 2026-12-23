/*
 * Modelos de documentos (SAX Web): tipos de documento, catálogo de variáveis e blocos prontos.
 *
 * Cada variável tem a chave gravada no modelo ({{grupo.campo}}), o grupo mostrado no painel do editor, o rótulo, o tipo
 * de formatação (services/documentos/formatar.js) e a descrição. "fonte" aponta para outro valor dos dados (ex.: o total
 * por extenso usa totais.geral com o tipo "extenso"). As variáveis de lista (item, servico, parcela...) só valem dentro de
 * uma linha repetida (atributo data-repetir="itens|servicos|parcelas|..." no <tr> ou no bloco). Uma lista com "pai" se
 * repete dentro da linha da lista pai (os itens de cada check-list dentro do check-list, como »»[CHEC] + »»[ITEN] do
 * desktop): o pai marca o grupo de linhas (<tbody data-repetir="checklists"> ou um <div>) e a lista filha, a linha dela.
 *
 * O motor (motor.js) só troca as variáveis que estão aqui: nada fora do catálogo chega ao documento.
 * Os dados vêm do provedor de cada tipo (provedores/venda.js), que monta o objeto { empresa, cliente, documento, ... }.
 */

/**
 * Tipos de documento de venda (cad_orca): orçamento (TIPO 1/2 em aberto), pedido (TIPO 1/2 aprovado em diante), contrato
 * (TIPO 4), ordem de serviço (TIPO 3, em qualquer fase, como o desktop: TIPO_DOC 'OS') e devolução de venda (TIPO 5, 'DV').
 */
const TIPOS = {
	orcamento_venda: {
		nome: 'Orçamento de venda', modulo: 'Vendas', provedor: 'venda',
		// SAX desktop: config_impressao.TIPO_DOC e a lista de marcadores do CadConfigImpressao.dfm
		desktop: 'OV', listaDesktop: 'OUTROS',
	},
	pedido_venda: { nome: 'Pedido de venda', modulo: 'Vendas', provedor: 'venda', desktop: 'PV', listaDesktop: 'OS' },
	contrato_venda: { nome: 'Contrato de venda', modulo: 'Vendas', provedor: 'venda', desktop: 'C', listaDesktop: 'OUTROS', contrato: true },
	ordem_servico: { nome: 'Ordem de serviço', modulo: 'Vendas', provedor: 'venda', desktop: 'OS', listaDesktop: 'OS' },
	devolucao_venda: { nome: 'Devolução de venda', modulo: 'Vendas', provedor: 'venda', desktop: 'DV', listaDesktop: 'OUTROS' },
	// PPCP > Ordens de produção > Imprimir com modelo (provedores/producao.js): os modelos 'PR' do SAX desktop
	ordem_producao: {
		nome: 'Ordem de produção', modulo: 'PPCP', provedor: 'producao', desktop: 'PR', listaDesktop: 'PR',
		grupos: ['Empresa', 'Ordem de produção', 'Produto da ordem', 'Componentes da ordem', 'Operações da ordem', 'Apontamentos da ordem', 'Pedidos de origem', 'Características da ordem',
			'Imagens da ordem', 'Recursos da ordem', 'Máquinas da ordem', 'Operadores da ordem', 'Usuário', 'Página'],
		blocos: ['cabecalho_empresa', 'op_completa', 'op_dados', 'op_caracteristicas', 'op_componentes', 'op_operacoes', 'op_apontamentos', 'op_pedidos', 'op_imagens', 'op_assinaturas', 'rodape_pagina'],
		listas: ['componentes_op', 'operacoes_op', 'apontamentos_op', 'pedidos_op', 'caracteristicas_op', 'imagens_op', 'recursos_op', 'maquinas_op', 'operadores_op'],
	},
	// Contábil e Escrita > Livro fiscal > Termos abertura/encerramento (provedores/livro_fiscal.js). Sem registro: os dados
	// vêm da tela do termo. Só os grupos e os blocos listados valem para ele (cliente, itens, totais... não existem aqui).
	termo_livro_fiscal: {
		nome: 'Termo de abertura/encerramento do livro fiscal', modulo: 'Contábil e Escrita', provedor: 'livro_fiscal', semRegistro: true,
		grupos: ['Empresa', 'Termo do livro fiscal', 'Página'], blocos: ['cabecalho_empresa', 'termo_livro_fiscal', 'rodape_pagina'],
	},
	// Financeiro > Recebimentos > Cobrança > Recibo personalizado (provedores/recebimento.js): no lugar do relatório FR3 da
	// empresa no SAX desktop. A prévia do editor usa dados de exemplo
	recibo_recebimento: {
		nome: 'Recibo de recebimento', modulo: 'Financeiro', provedor: 'recebimento', semRegistro: true,
		grupos: ['Empresa', 'Cliente', 'Recebimento', 'Títulos recebidos', 'Formas de pagamento', 'Parcelas em aberto', 'Assinaturas', 'Página'],
		blocos: ['cabecalho_empresa', 'dados_cliente', 'recibo_recebimento', 'assinaturas', 'rodape_pagina'], listas: ['titulos', 'formas', 'em_aberto'],
	},
};

/** Listas que se repetem: nome do data-repetir → nome da variável de cada linha. */
const LISTAS = {
	itens: { escopo: 'item', rotulo: 'Item (produto)', plural: 'Itens (produtos)' },
	servicos: { escopo: 'servico', rotulo: 'Serviço', plural: 'Serviços' },
	parcelas: { escopo: 'parcela', rotulo: 'Parcela', plural: 'Parcelas' },
	// Ordem de serviço: check-lists da OS (check_os), cada um com os itens marcados
	checklists: { escopo: 'checklist', rotulo: 'Check-list', plural: 'Check-lists', tipos: ['ordem_servico'] },
	checklist_itens: { escopo: 'checklist_item', rotulo: 'Item do check-list', plural: 'Itens do check-list', tipos: ['ordem_servico'], pai: 'checklists', campo: 'itens_lista' },
	// Produtos com grade (grad_orca): uma linha por grade, como »»[GRAD] do desktop
	grades: { escopo: 'grade', rotulo: 'Grade', plural: 'Grades' },
	// Cliente: contatos ativos (cli_cont) e sócios (cli_socios), como »»[CONT] e »»[SOCIO] do desktop
	contatos: { escopo: 'contato', rotulo: 'Contato do cliente', plural: 'Contatos do cliente' },
	socios: { escopo: 'socio', rotulo: 'Sócio do cliente', plural: 'Sócios do cliente' },
	// Vendedores do documento (vend_orca), como »»[VEND] do desktop
	vendedores: { escopo: 'vendedor_lista', rotulo: 'Vendedor do documento', plural: 'Vendedores do documento' },
	// Composição de cada produto (comp_orca), dentro da linha do produto, como »»[PROD] + »»[COMP] do desktop
	composicao: { escopo: 'componente', rotulo: 'Item da composição', plural: 'Itens da composição', pai: 'itens', campo: 'composicao' },
	// Subprodutos de todos os produtos (soma por subproduto), como »»[SUBP]
	subprodutos: { escopo: 'subproduto', rotulo: 'Subproduto', plural: 'Subprodutos' },
	// Parcelas de serviço (parcela_servico_orcamento), como »»[PARCS]
	parcelas_servico: { escopo: 'parcela_servico', rotulo: 'Parcela de serviço', plural: 'Parcelas de serviço' },
	// Previsão de viagem do orçamento/pedido (previsao_viagem_orcamento), uma linha por tipo de veículo (chamado 51693)
	viagens: { escopo: 'viagem', rotulo: 'Viagem prevista', plural: 'Viagens previstas', tipos: ['orcamento_venda', 'pedido_venda'] },
	// Ordem de produção: como [COMP], [OPER], [APON], [CONT], [CARA], [RECU], [MAQU] e [TERC] do desktop, mais as imagens
	componentes_op: { escopo: 'material', rotulo: 'Componente da ordem', plural: 'Componentes da ordem', tipos: ['ordem_producao'] },
	operacoes_op: { escopo: 'operacao', rotulo: 'Operação da ordem', plural: 'Operações da ordem', tipos: ['ordem_producao'] },
	apontamentos_op: { escopo: 'apontamento', rotulo: 'Apontamento da ordem', plural: 'Apontamentos da ordem', tipos: ['ordem_producao'] },
	pedidos_op: { escopo: 'pedido', rotulo: 'Pedido de origem', plural: 'Pedidos de origem', tipos: ['ordem_producao'] },
	caracteristicas_op: { escopo: 'caracteristica', rotulo: 'Característica da ordem', plural: 'Características da ordem', tipos: ['ordem_producao'] },
	imagens_op: { escopo: 'imagem', rotulo: 'Imagem da ordem', plural: 'Imagens da ordem', tipos: ['ordem_producao'] },
	recursos_op: { escopo: 'recurso', rotulo: 'Recurso da ordem', plural: 'Recursos da ordem', tipos: ['ordem_producao'] },
	maquinas_op: { escopo: 'maquina', rotulo: 'Máquina da ordem', plural: 'Máquinas da ordem', tipos: ['ordem_producao'] },
	operadores_op: { escopo: 'operador', rotulo: 'Operador da ordem', plural: 'Operadores da ordem', tipos: ['ordem_producao'] },
	// Recibo de recebimento: títulos da baixa, formas de pagamento e parcelas do cliente ainda em aberto
	titulos: { escopo: 'titulo', rotulo: 'Título recebido', plural: 'Títulos recebidos', tipos: ['recibo_recebimento'] },
	formas: { escopo: 'forma', rotulo: 'Forma de pagamento', plural: 'Formas de pagamento', tipos: ['recibo_recebimento'] },
	em_aberto: { escopo: 'aberta', rotulo: 'Parcela em aberto', plural: 'Parcelas em aberto', tipos: ['recibo_recebimento'] },
};
// Nome da lista de produtos conforme o tipo (na OS são as peças; na devolução, os itens devolvidos)
const ROTULO_ITENS = { ordem_servico: ['Peça (produto)', 'Peças (produtos)'], devolucao_venda: ['Item devolvido', 'Itens devolvidos'] };

/** Listas do tipo, com o nome certo dos itens. */
function listas(tipo) {
	return Object.entries(LISTAS).filter(([chave, l]) => (!l.tipos || l.tipos.includes(tipo)) && (!TIPOS[tipo] || !TIPOS[tipo].listas || TIPOS[tipo].listas.includes(chave))).map(([chave, l]) => {
		const r = chave === 'itens' && ROTULO_ITENS[tipo];
		return { chave, escopo: l.escopo, rotulo: r ? r[0] : l.rotulo, plural: r ? r[1] : l.plural, pai: l.pai || null };
	});
}

/** Linhas da lista: as do documento ou, na lista filha, as da linha do pai (escopo). */
function linhasDaLista(chave, dados, escopo = {}) {
	const l = LISTAS[chave];
	if (!l) return [];
	if (!l.pai) return Array.isArray(dados && dados[chave]) ? dados[chave] : [];
	const pai = escopo[LISTAS[l.pai].escopo];
	return pai && Array.isArray(pai[l.campo]) ? pai[l.campo] : [];
}

/**
 * Séries de posição fixa do desktop (Q00–Q39, V00–V47, W15–W62): a 1ª, a 2ª... classificação fiscal, parcela e parcela de
 * serviço, cada uma com variáveis próprias ({{parcela_fixa.p01_valor}}), para modelos montados por posição.
 */
function SERIES_FIXAS() {
	const serie = (grupo, escopo, quantas, rotulo, campos) => ({
		grupo, ajuda: `Posição fixa: a 1ª, a 2ª... ${rotulo} (até ${quantas}); sem ela, sai vazio. Para repetir uma linha por registro, use a lista.`,
		itens: Array.from({ length: quantas }, (x, k) => campos.map(([campo, nome, tipo]) => {
			const p = String(k + 1).padStart(2, '0');
			return [`${escopo}.p${p}_${campo}`, `${k + 1}ª ${rotulo}: ${nome}`, tipo];
		})).flat(),
	});
	const parcela = [['numero', 'número', 'inteiro'], ['valor', 'valor', 'moeda'], ['vencimento', 'vencimento', 'data'], ['tipo_recebimento', 'tipo de recebimento', 'texto']];
	return [
		serie('Classificações fiscais (posição fixa)', 'classificacao_fixa', 10, 'classificação', [['codigo', 'código', 'texto'], ['ncm', 'NCM', 'texto'], ['descricao', 'descrição', 'texto']]),
		serie('Parcelas (posição fixa)', 'parcela_fixa', 12, 'parcela', parcela),
		serie('Parcelas de serviço (posição fixa)', 'parcela_servico_fixa', 12, 'parcela de serviço', parcela),
	];
}

// [chave, rótulo, tipo, descrição, extras]
const GRUPOS = [
	{ grupo: 'Empresa', itens: [
		['empresa.logo', 'Logomarca', 'imagem', 'Logomarca da empresa do documento (Empresas > logomarca do MaestriaTech desktop).'],
		['empresa.razao_social', 'Razão social', 'texto'],
		['empresa.nome_fantasia', 'Nome fantasia', 'texto'],
		['empresa.cnpj', 'CNPJ', 'documento'],
		['empresa.inscricao_estadual', 'Inscrição estadual', 'texto'],
		['empresa.endereco', 'Endereço', 'texto', 'Logradouro, número e complemento.'],
		['empresa.bairro', 'Bairro', 'texto'],
		['empresa.cidade', 'Cidade', 'texto'],
		['empresa.uf', 'Estado (UF)', 'texto'],
		['empresa.cidade_uf', 'Cidade/UF', 'texto'],
		['empresa.cep', 'CEP', 'cep'],
		['empresa.telefone', 'Telefone', 'telefone'],
		['empresa.fax', 'Fax', 'telefone'],
		['empresa.email', 'E-mail', 'texto'],
		['empresa.site', 'Site', 'texto'],
	] },
	{ grupo: 'Cliente', itens: [
		['cliente.codigo', 'Código', 'texto'],
		['cliente.nome', 'Nome / razão social', 'texto'],
		['cliente.apelido', 'Apelido / nome fantasia', 'texto'],
		['cliente.documento', 'CPF / CNPJ', 'documento'],
		['cliente.rg_ie', 'RG / inscrição estadual', 'texto'],
		['cliente.data_nascimento', 'Data de nascimento / fundação', 'data'],
		['cliente.endereco', 'Endereço completo', 'texto', 'Logradouro, número e complemento.'],
		['cliente.logradouro', 'Logradouro', 'texto'],
		['cliente.numero', 'Número', 'texto'],
		['cliente.complemento', 'Complemento', 'texto'],
		['cliente.bairro', 'Bairro', 'texto'],
		['cliente.cidade', 'Cidade', 'texto'],
		['cliente.uf', 'Estado (UF)', 'texto'],
		['cliente.cidade_uf', 'Cidade/UF', 'texto'],
		['cliente.cep', 'CEP', 'cep'],
		['cliente.telefone', 'Telefone comercial', 'telefone'],
		['cliente.telefone_residencial', 'Telefone residencial / fax', 'telefone'],
		['cliente.celular', 'Celular', 'telefone'],
		['cliente.email', 'E-mail', 'texto'],
		['cliente.pai', 'Nome do pai', 'texto'],
		['cliente.mae', 'Nome da mãe', 'texto'],
		['cliente.email_fiscal', 'E-mail fiscal', 'texto'],
		['cliente.local_trabalho', 'Local de trabalho', 'texto'],
		['cliente.cargo', 'Cargo ou função', 'texto'],
		['cliente.rede_codigo', 'Código da rede/grupo', 'texto'],
		['cliente.rede_nome', 'Rede/grupo', 'texto'],
	] },
	{ grupo: 'Veículo', ajuda: 'Veículo informado no documento (cadastro de veículos).', itens: [
		['veiculo.placa', 'Placa', 'texto'],
		['veiculo.marca', 'Marca', 'texto'],
		['veiculo.modelo', 'Modelo', 'texto'],
		['veiculo.ano', 'Ano', 'texto'],
		['veiculo.combustivel', 'Combustível', 'texto'],
		['veiculo.quilometragem', 'Quilometragem atual', 'inteiro', 'Quilometragem informada no documento.'],
		['veiculo.frota', 'Frota', 'texto'],
	] },
	{ grupo: 'Entrega', itens: [
		['entrega.endereco', 'Endereço de entrega', 'texto', 'Logradouro, número e complemento da entrega (do documento).'],
		['entrega.bairro', 'Bairro de entrega', 'texto'],
		['entrega.cidade', 'Cidade de entrega', 'texto'],
		['entrega.uf', 'Estado de entrega (UF)', 'texto'],
		['entrega.cep', 'CEP de entrega', 'cep'],
		['entrega.informacoes', 'Informações de entrega', 'texto'],
	] },
	{ grupo: 'Documento', itens: [
		['documento.numero', 'Número', 'texto'],
		['documento.tipo', 'Tipo (orçamento, pedido, contrato, OS, devolução)', 'texto'],
		['documento.situacao', 'Situação', 'texto'],
		['documento.status', 'Status', 'texto'],
		['documento.data_cadastro', 'Data de cadastro', 'data'],
		['documento.hora_cadastro', 'Hora de cadastro', 'hora'],
		['documento.data_emissao', 'Data de emissão', 'data', 'Data do pedido; sem ela, a data de cadastro.'],
		['documento.data_emissao_extenso', 'Data de emissão por extenso', 'data_extenso', '', { fonte: 'documento.data_emissao' }],
		['documento.data_aprovacao', 'Data de aprovação', 'data'],
		['documento.validade', 'Validade', 'data'],
		['documento.previsao_entrega', 'Previsão de entrega', 'data'],
		['documento.contato', 'Contato', 'texto'],
		['documento.forma_pagamento', 'Forma de pagamento', 'texto'],
		['documento.tipo_pedido', 'Tipo do pedido', 'texto'],
		['documento.id_interna', 'Identificação interna', 'texto'],
		['documento.setor', 'Setor', 'texto'],
		['documento.setor_codigo', 'Código do setor', 'texto'],
		['documento.tipo_frete', 'Frete por conta de', 'texto'],
		['documento.observacoes', 'Observações', 'texto'],
		['documento.observacoes_2', 'Observações (2)', 'texto'],
		['documento.origem', 'Pedido de origem', 'texto', 'Pedido/orçamento de onde o registro foi gerado (na devolução, a venda devolvida, quando informada).'],
		['documento.data_hoje', 'Data de hoje', 'data'],
		['documento.data_hoje_extenso', 'Data de hoje por extenso', 'data_extenso', '', { fonte: 'documento.data_hoje' }],
		['documento.hora_hoje', 'Hora atual', 'hora'],
		['documento.status_codigo', 'Código do status', 'texto'],
		['documento.hora_previsao', 'Horário previsto de entrega', 'hora'],
		['documento.tabela', 'Tabela', 'texto', 'Campo "Tabela" do documento.'],
		['documento.tabela_preco_codigo', 'Tabela de preço única: código', 'texto'],
		['documento.tabela_preco', 'Tabela de preço única: descrição', 'texto'],
		['documento.dados_complementares', 'Dados complementares', 'texto'],
		['documento.observacao_fixa', 'Observação fixa da empresa', 'texto', 'Observações do cadastro da empresa (na ordem de serviço, a mensagem técnica).'],
		['documento.garantia', 'Garantia (da empresa)', 'texto', 'Texto de garantia do cadastro da empresa.'],
		['documento.placa_veiculo', 'Placa do veículo (transporte)', 'texto'],
		['documento.uf_veiculo', 'Estado do veículo (transporte)', 'texto'],
		['documento.numero_veiculo', 'Número (transporte)', 'texto'],
		['documento.prazo_medio', 'Prazo médio', 'numero'],
		['documento.volumes', 'Volumes', 'numero'],
		['documento.especie', 'Espécie (unidade do volume)', 'texto'],
		['documento.metros_cubicos', 'Metros cúbicos', 'quantidade'],
		['documento.peso_bruto', 'Peso bruto', 'quantidade'],
		['documento.peso_liquido', 'Peso líquido (do documento)', 'quantidade', 'Campo "Peso líquido" do documento (no desktop, "Total peso").'],
		['documento.caracteristica_peso', 'Característica do peso', 'texto'],
		['documento.caracteristica_volume', 'Característica do volume', 'texto'],
		['documento.contrato_solicitante', 'Contrato do solicitante', 'texto'],
		['documento.os_solicitante', 'Ordem de serviço do solicitante', 'texto'],
		['documento.empenho_produto', 'Empenho do produto do solicitante', 'texto'],
		['documento.empenho_servico', 'Empenho do serviço do solicitante', 'texto'],
		['documento.responsavel_coleta_codigo', 'Responsável pela coleta: código', 'texto'],
		['documento.responsavel_coleta', 'Responsável pela coleta', 'texto'],
		['documento.colunas_grade', 'Colunas dos itens das grades', 'texto', 'Tamanhos/cores dos produtos das grades do documento (cabeçalho da grade única do desktop).'],
	] },
	{ grupo: 'Transportadora', ajuda: 'Transportadora do documento; sem transportadora, o nome sai "O MESMO", como no desktop.', itens: [
		['transportadora.nome', 'Nome / razão social', 'texto'],
		['transportadora.endereco', 'Endereço', 'texto'],
		['transportadora.numero', 'Número', 'texto'],
		['transportadora.complemento', 'Complemento', 'texto'],
		['transportadora.bairro', 'Bairro', 'texto'],
		['transportadora.cidade', 'Cidade', 'texto'],
		['transportadora.uf', 'Estado (UF)', 'texto'],
		['transportadora.cep', 'CEP', 'cep'],
		['transportadora.telefone', 'Telefone', 'telefone'],
		['transportadora.celular', 'Celular', 'telefone'],
	] },
	{ grupo: 'Contatos do cliente', lista: 'contatos', ajuda: 'Contatos ativos do cliente. Use dentro de uma linha marcada com "Repetir para cada contato do cliente".', itens: [
		['contato.nome', 'Nome', 'texto'],
		['contato.data_nascimento', 'Data de nascimento', 'data'],
		['contato.telefone', 'Telefone', 'telefone'],
		['contato.ramal', 'Ramal', 'texto'],
		['contato.fax', 'Fax', 'telefone'],
		['contato.celular', 'Celular', 'telefone'],
		['contato.email', 'E-mail', 'texto'],
		['contato.setor', 'Setor', 'texto'],
		['contato.observacoes', 'Observações', 'texto'],
		['contato.endereco', 'Endereço', 'texto'],
		['contato.numero', 'Número', 'texto'],
		['contato.complemento', 'Complemento', 'texto'],
		['contato.bairro', 'Bairro', 'texto'],
		['contato.cep', 'CEP', 'cep'],
		['contato.cidade', 'Cidade', 'texto'],
		['contato.uf', 'Estado (UF)', 'texto'],
		['contato.pais', 'País', 'texto'],
		['contato.email_endereco', 'E-mail do endereço', 'texto'],
		['contato.cno', 'Código CNO', 'texto'],
		['contato.cni', 'Código CNI', 'texto'],
	] },
	{ grupo: 'Sócios do cliente', lista: 'socios', ajuda: 'Use dentro de uma linha marcada com "Repetir para cada sócio do cliente".', itens: [
		['socio.nome', 'Nome', 'texto'],
		['socio.cpf', 'CPF', 'documento'],
		['socio.data_nascimento', 'Data de nascimento', 'data'],
		['socio.quota', 'Quota', 'numero'],
	] },
	{ grupo: 'Vendedor', itens: [
		['vendedor.codigo', 'Código', 'texto'],
		['vendedor.nome', 'Nome', 'texto'],
		['vendedor.apelido', 'Apelido', 'texto'],
		['vendedor.telefone', 'Telefone', 'telefone'],
		['vendedor.celular', 'Celular', 'telefone'],
		['vendedor.email', 'E-mail', 'texto'],
		['vendedor.endereco', 'Endereço', 'texto'],
		['vendedor.bairro', 'Bairro', 'texto'],
		['vendedor.cidade', 'Cidade', 'texto'],
		['vendedor.uf', 'Estado (UF)', 'texto'],
		['vendedor.cep', 'CEP', 'cep'],
		['vendedor.data_ativacao', 'Data de ativação', 'data'],
	] },
	{ grupo: 'Vendedores do documento', lista: 'vendedores', ajuda: 'Todos os vendedores do documento. Use dentro de uma linha marcada com "Repetir para cada vendedor do documento".', itens: [
		['vendedor_lista.codigo', 'Código', 'texto'],
		['vendedor_lista.nome', 'Nome', 'texto'],
		['vendedor_lista.apelido', 'Apelido', 'texto'],
		['vendedor_lista.endereco', 'Endereço', 'texto'],
		['vendedor_lista.bairro', 'Bairro', 'texto'],
		['vendedor_lista.cidade', 'Cidade', 'texto'],
		['vendedor_lista.uf', 'Estado (UF)', 'texto'],
		['vendedor_lista.cep', 'CEP', 'cep'],
		['vendedor_lista.telefone', 'Telefone', 'telefone'],
		['vendedor_lista.celular', 'Celular', 'telefone'],
		['vendedor_lista.email', 'E-mail', 'texto'],
		['vendedor_lista.data_ativacao', 'Data de ativação', 'data'],
	] },
	{ grupo: 'Usuário', itens: [
		['usuario.nome', 'Nome de quem imprime', 'texto'],
		['usuario.apelido', 'Apelido de quem imprime', 'texto'],
		['usuario.email', 'E-mail de quem imprime', 'texto'],
		['usuario.codigo', 'Código de quem imprime', 'texto'],
		['usuario.endereco', 'Endereço de quem imprime', 'texto'],
		['usuario.bairro', 'Bairro de quem imprime', 'texto'],
		['usuario.cidade', 'Cidade de quem imprime', 'texto'],
		['usuario.uf', 'Estado (UF) de quem imprime', 'texto'],
		['usuario.cep', 'CEP de quem imprime', 'cep'],
		['usuario.telefone', 'Telefone de quem imprime', 'telefone'],
		['usuario.celular', 'Celular de quem imprime', 'telefone'],
	] },
	{ grupo: 'Itens', nomes: { ordem_servico: 'Peças', devolucao_venda: 'Itens devolvidos' }, lista: 'itens', ajuda: 'Use dentro de uma linha de tabela marcada com "Repetir para cada item".', itens: [
		['item.sequencia', 'Sequência', 'inteiro'],
		['item.codigo', 'Código do produto', 'texto'],
		['item.codigo_barras', 'Código de barras / nº do fabricante', 'texto'],
		['item.identificacao_1', 'Identificação 1', 'texto', 'Número original do produto (no desktop, "Identificação 1").'],
		['item.identificacao_2', 'Identificação 2', 'texto', 'Outro código do produto (no desktop, "Identificação 2").'],
		['item.descricao', 'Descrição', 'texto'],
		['item.complemento', 'Complemento', 'texto'],
		['item.referencia', 'Referência', 'texto'],
		['item.marca', 'Marca', 'texto'],
		['item.ncm', 'Classificação fiscal (NCM)', 'texto'],
		['item.unidade', 'Unidade', 'texto'],
		['item.quantidade', 'Quantidade', 'quantidade'],
		['item.unitario', 'Valor unitário', 'moeda'],
		['item.desconto', 'Desconto (valor)', 'moeda'],
		['item.percentual_desconto', 'Desconto (%)', 'percentual'],
		['item.unitario_liquido', 'Valor unitário com desconto', 'moeda'],
		['item.total_bruto', 'Total sem desconto', 'moeda'],
		['item.total', 'Total', 'moeda'],
		['item.percentual_ipi', 'Alíquota do IPI', 'texto', 'Em % ou, no IPI por unidade, o valor por unidade.'],
		['item.ipi', 'Valor do IPI', 'moeda'],
		['item.icms_st_unitario', 'ICMS-ST unitário', 'moeda'],
		['item.icms_st', 'ICMS-ST do item', 'moeda'],
		['item.unitario_tributos', 'Valor unitário + tributos', 'moeda', 'Total do item com desconto, IPI e ICMS-ST, dividido pela quantidade.'],
		['item.total_tributos', 'Total + tributos', 'moeda', 'Total do item com desconto, mais IPI e ICMS-ST.'],
		['item.aprovado', 'Aprovado', 'texto', 'Aprovado, reprovado, garantia, cortesia, produção, trazido ou repasse.'],
		['item.estoque', 'Estoque', 'quantidade', 'Estoque do produto no setor do documento.'],
		['item.estoque_real', 'Estoque real', 'quantidade', 'Estoque real do produto no setor do documento (fórmula do estoque real da empresa).'],
		['item.codigo_cliente', 'Código do produto no cliente', 'texto'],
		['item.descricao_cliente', 'Descrição do produto no cliente', 'texto'],
		['item.descricao_reduzida', 'Descrição reduzida', 'texto'],
		['item.referencia_codigo', 'Código da referência', 'texto'],
		['item.referencia_descricao', 'Descrição da referência', 'texto'],
		['item.referencias', 'Referências do item', 'texto', 'Referências escolhidas no item (referência/descrição), separadas por vírgula.'],
		['item.referencias_quebra', 'Referências do item (uma por linha)', 'texto'],
		['item.aplicacao', 'Aplicação', 'texto'],
		['item.mensagem', 'Mensagem do produto', 'texto'],
		['item.classificacao_codigo', 'Classificação fiscal (código reduzido)', 'texto'],
		['item.local', 'Local do produto', 'texto', 'Local do produto no setor do documento.'],
		['item.ambiente', 'Ambiente', 'texto'],
		['item.data_prevista_entrega', 'Previsão de entrega do item', 'data'],
		['item.unidade_1', 'Unidade 1', 'texto'],
		['item.unidade_2', 'Unidade 2', 'texto'],
		['item.unidade_3', 'Unidade 3', 'texto'],
		['item.descricao_unidade', 'Descrição da unidade', 'texto'],
		['item.descricao_unidade_1', 'Descrição da unidade 1', 'texto'],
		['item.descricao_unidade_2', 'Descrição da unidade 2', 'texto'],
		['item.descricao_unidade_3', 'Descrição da unidade 3', 'texto'],
		['item.quantidade_1', 'Quantidade na unidade 1', 'quantidade'],
		['item.quantidade_2', 'Quantidade na unidade 2', 'quantidade'],
		['item.quantidade_3', 'Quantidade na unidade 3', 'quantidade'],
		['item.unitario_1', 'Valor unitário na unidade 1', 'moeda'],
		['item.unitario_2', 'Valor unitário na unidade 2', 'moeda'],
		['item.unitario_3', 'Valor unitário na unidade 3', 'moeda'],
		['item.unidade_menor', 'Unidade de menor fator', 'texto'],
		['item.descricao_unidade_menor', 'Descrição da unidade de menor fator', 'texto'],
		['item.quantidade_menor', 'Quantidade na unidade de menor fator', 'quantidade'],
		['item.unitario_menor', 'Valor unitário na unidade de menor fator', 'moeda'],
		['item.quantidade_caracteristica', 'Quantidade pelas características', 'quantidade', 'Quantidade dividida pelas características (medidas) do item.'],
		['item.quantidade_divisao', 'Quantidade pela característica de divisão', 'quantidade'],
		['item.custo_medio', 'Custo médio', 'moeda'],
		['item.ultimo_custo', 'Último custo', 'moeda'],
		['item.preco_tabela', 'Preço unitário de tabela', 'moeda'],
		['item.custo_medio_total', 'Custo médio total', 'moeda'],
		['item.ultimo_custo_total', 'Último custo total', 'moeda'],
		['item.preco_tabela_total', 'Preço de tabela total', 'moeda'],
		['item.desconto_tabela', 'Desconto sobre a tabela (valor)', 'moeda'],
		['item.percentual_desconto_tabela', 'Desconto sobre a tabela (%)', 'percentual'],
		['item.percentual_icms_st', 'Alíquota do ICMS-ST', 'percentual'],
		['item.base_icms', 'Base do ICMS', 'moeda'],
		['item.icms', 'Valor do ICMS', 'moeda'],
		['item.aliquota_icms', 'Alíquota do ICMS', 'numero'],
		['item.garantia_meses', 'Garantia (meses)', 'inteiro'],
		['item.garantia_ate', 'Garantia até', 'data'],
		['item.lotes', 'Lotes/séries', 'texto'],
		['item.lotes_quebra', 'Lotes/séries (um por linha)', 'texto'],
		['item.peso', 'Peso', 'quantidade', 'Peso do item (o informado ou peso do produto × quantidade).'],
		['item.peso_total', 'Peso unitário × quantidade', 'quantidade'],
		['item.valor_por_peso', 'Valor unitário / peso unitário', 'quantidade'],
		['item.volumes', 'Volumes', 'numero'],
		['item.foto', 'Foto do produto', 'imagem', 'Primeira foto do produto. Use numa imagem (como a logomarca).'],
		['item.edicao_numero', 'Edição: número', 'texto'],
		['item.edicao_mes_ano', 'Edição: mês/ano', 'texto'],
		['item.edicao_volume', 'Edição: volume', 'texto'],
		['item.edicao_status', 'Edição: status', 'texto'],
		['item.edicao_lancamento', 'Edição: lançamento', 'data'],
		['item.edicao_liberacao', 'Edição: liberação', 'data'],
		['item.edicao_fechamento', 'Edição: fechamento', 'data'],
		['item.periodico_codigo', 'Periódico: código', 'texto'],
		['item.periodico', 'Periódico', 'texto'],
	] },
	{ grupo: 'Composição do produto', lista: 'composicao', ajuda: 'Itens da composição de cada produto: use numa linha marcada com "Repetir para cada item da composição", dentro do grupo de linhas que repete cada item.', itens: [
		['componente.sequencia', 'Sequência', 'inteiro'],
		['componente.codigo', 'Código', 'texto'],
		['componente.codigo_barras', 'Código de barras / nº do fabricante', 'texto'],
		['componente.identificacao_1', 'Identificação 1', 'texto'],
		['componente.descricao', 'Descrição', 'texto'],
		['componente.descricao_reduzida', 'Descrição reduzida', 'texto'],
		['componente.aplicacao', 'Aplicação', 'texto'],
		['componente.mensagem', 'Mensagem do produto', 'texto'],
		['componente.unidade', 'Unidade', 'texto'],
		['componente.quantidade', 'Quantidade', 'quantidade'],
		['componente.custo_medio', 'Custo médio', 'moeda'],
		['componente.ultimo_custo', 'Último custo', 'moeda'],
		['componente.custo_medio_total', 'Custo médio total', 'moeda'],
		['componente.ultimo_custo_total', 'Último custo total', 'moeda'],
		['componente.garantia_meses', 'Garantia (meses)', 'inteiro'],
		['componente.garantia_ate', 'Garantia até', 'data'],
	] },
	{ grupo: 'Subprodutos', lista: 'subprodutos', ajuda: 'Subprodutos de todos os produtos, somados. Use dentro de uma linha marcada com "Repetir para cada subproduto".', itens: [
		['subproduto.sequencia', 'Sequência', 'inteiro'],
		['subproduto.codigo', 'Código', 'texto'],
		['subproduto.codigo_barras', 'Código de barras / nº do fabricante', 'texto'],
		['subproduto.identificacao_1', 'Identificação 1', 'texto'],
		['subproduto.descricao', 'Descrição', 'texto'],
		['subproduto.descricao_reduzida', 'Descrição reduzida', 'texto'],
		['subproduto.aplicacao', 'Aplicação', 'texto'],
		['subproduto.mensagem', 'Mensagem do produto', 'texto'],
		['subproduto.unidade', 'Unidade', 'texto'],
		['subproduto.quantidade', 'Quantidade', 'quantidade'],
		['subproduto.custo_medio', 'Custo médio', 'moeda'],
		['subproduto.ultimo_custo', 'Último custo', 'moeda'],
		['subproduto.custo_medio_total', 'Custo médio total', 'moeda'],
		['subproduto.ultimo_custo_total', 'Último custo total', 'moeda'],
		['subproduto.garantia_meses', 'Garantia (meses)', 'inteiro'],
		['subproduto.garantia_ate', 'Garantia até', 'data'],
	] },
	{ grupo: 'Serviços', lista: 'servicos', ajuda: 'Use dentro de uma linha de tabela marcada com "Repetir para cada serviço".', itens: [
		['servico.sequencia', 'Sequência', 'inteiro'],
		['servico.codigo', 'Código do serviço', 'texto'],
		['servico.descricao', 'Descrição', 'texto'],
		['servico.complemento', 'Complemento', 'texto'],
		['servico.quantidade', 'Quantidade', 'quantidade'],
		['servico.unitario', 'Valor unitário', 'moeda'],
		['servico.desconto', 'Desconto (valor)', 'moeda'],
		['servico.percentual_desconto', 'Desconto (%)', 'percentual'],
		['servico.total_bruto', 'Total sem desconto', 'moeda'],
		['servico.total', 'Total', 'moeda'],
		['servico.grupo', 'Grupo do serviço', 'texto'],
		['servico.aprovado', 'Aprovado', 'texto', 'Aprovado, reprovado, garantia, contrato, cortesia ou trazido.'],
		['servico.tipo', 'Tipo de serviço', 'texto'],
		['servico.marca', 'Marca', 'texto'],
		['servico.modelo', 'Modelo', 'texto'],
		['servico.outro_codigo', 'Outro código', 'texto'],
		['servico.garantia_meses', 'Garantia (meses)', 'inteiro'],
		['servico.garantia_ate', 'Garantia até', 'data'],
	] },
	{ grupo: 'Grades', lista: 'grades', ajuda: 'Produtos com grade, uma linha por grade. Use dentro de uma linha marcada com "Repetir para cada grade".', itens: [
		['grade.sequencia', 'Sequência', 'inteiro'],
		['grade.codigo', 'Código da grade', 'texto'],
		['grade.referencia', 'Referência / nº original', 'texto'],
		['grade.descricao', 'Descrição', 'texto'],
		['grade.descricao_reduzida', 'Descrição reduzida', 'texto'],
		['grade.aplicacao', 'Aplicação', 'texto'],
		['grade.marca', 'Marca', 'texto'],
		['grade.ncm', 'Classificação fiscal (NCM)', 'texto'],
		['grade.unidade', 'Unidade', 'texto'],
		['grade.quantidade', 'Quantidade', 'quantidade'],
		['grade.unitario', 'Valor unitário', 'moeda'],
		['grade.desconto_unitario', 'Desconto unitário', 'moeda'],
		['grade.unitario_liquido', 'Valor unitário com desconto', 'moeda'],
		['grade.total_bruto', 'Total sem desconto', 'moeda'],
		['grade.desconto', 'Desconto (valor)', 'moeda'],
		['grade.percentual_desconto', 'Desconto (%)', 'percentual'],
		['grade.total', 'Total', 'moeda'],
		['grade.classificacao_codigo', 'Classificação fiscal (código reduzido)', 'texto'],
		['grade.local', 'Local do produto', 'texto'],
		['grade.unidade_1', 'Unidade 1', 'texto'],
		['grade.unidade_2', 'Unidade 2', 'texto'],
		['grade.unidade_3', 'Unidade 3', 'texto'],
		['grade.descricao_unidade', 'Descrição da unidade', 'texto'],
		['grade.descricao_unidade_1', 'Descrição da unidade 1', 'texto'],
		['grade.descricao_unidade_2', 'Descrição da unidade 2', 'texto'],
		['grade.descricao_unidade_3', 'Descrição da unidade 3', 'texto'],
		['grade.quantidade_1', 'Quantidade na unidade 1', 'quantidade'],
		['grade.quantidade_2', 'Quantidade na unidade 2', 'quantidade'],
		['grade.quantidade_3', 'Quantidade na unidade 3', 'quantidade'],
		['grade.unitario_1', 'Valor unitário na unidade 1', 'moeda'],
		['grade.unitario_2', 'Valor unitário na unidade 2', 'moeda'],
		['grade.unitario_3', 'Valor unitário na unidade 3', 'moeda'],
		['grade.unidade_menor', 'Unidade de menor fator', 'texto'],
		['grade.descricao_unidade_menor', 'Descrição da unidade de menor fator', 'texto'],
		['grade.quantidade_menor', 'Quantidade na unidade de menor fator', 'quantidade'],
		['grade.unitario_menor', 'Valor unitário na unidade de menor fator', 'moeda'],
		['grade.ipi', 'Valor do IPI', 'moeda', 'Sempre zero, como no desktop.'],
		['grade.percentual_ipi', 'IPI (%)', 'percentual', 'Sempre zero, como no desktop.'],
		['grade.quantidades_itens', 'Quantidades por item da grade', 'texto', 'Quantidade de cada tamanho/cor da grade ("P: 4, M: 5").'],
	] },
	{ grupo: 'Parcelas', lista: 'parcelas', ajuda: 'Use dentro de uma linha de tabela marcada com "Repetir para cada parcela".', itens: [
		['parcela.numero', 'Número da parcela', 'inteiro'],
		['parcela.vencimento', 'Vencimento', 'data'],
		['parcela.dias', 'Dias para o vencimento', 'inteiro', 'Dias entre a emissão do documento e o vencimento.'],
		['parcela.valor', 'Valor', 'moeda'],
		['parcela.valor_extenso', 'Valor por extenso', 'extenso', '', { fonte: 'parcela.valor' }],
		['parcela.tipo_recebimento', 'Tipo de recebimento', 'texto'],
	] },
	{ grupo: 'Parcelas de serviço', lista: 'parcelas_servico', ajuda: 'Use dentro de uma linha marcada com "Repetir para cada parcela de serviço".', itens: [
		['parcela_servico.numero', 'Número da parcela', 'inteiro'],
		['parcela_servico.vencimento', 'Vencimento', 'data'],
		['parcela_servico.dias', 'Dias para o vencimento', 'inteiro', 'Dias de hoje até o vencimento (0 se já venceu).'],
		['parcela_servico.valor', 'Valor', 'moeda'],
		['parcela_servico.valor_extenso', 'Valor por extenso', 'extenso', '', { fonte: 'parcela_servico.valor' }],
		['parcela_servico.tipo_recebimento', 'Tipo de recebimento', 'texto'],
	] },
	{ grupo: 'Totais', itens: [
		['totais.produtos_bruto', 'Produtos sem desconto', 'moeda'],
		['totais.desconto_produtos', 'Desconto dos produtos', 'moeda'],
		['totais.produtos', 'Produtos com desconto', 'moeda'],
		['totais.servicos_bruto', 'Serviços sem desconto', 'moeda'],
		['totais.desconto_servicos', 'Desconto dos serviços', 'moeda'],
		['totais.servicos', 'Serviços com desconto', 'moeda'],
		['totais.descontos', 'Total dos descontos', 'moeda'],
		['totais.percentual_descontos', 'Total dos descontos (%)', 'percentual'],
		['totais.frete', 'Frete', 'moeda'],
		['totais.seguro', 'Seguro', 'moeda'],
		['totais.outras_despesas', 'Outras despesas', 'moeda'],
		['totais.ipi', 'IPI', 'moeda'],
		['totais.icms_st', 'ICMS ST', 'moeda'],
		['totais.iss', 'ISSQN', 'moeda'],
		['totais.geral_bruto', 'Total geral sem desconto', 'moeda'],
		['totais.geral', 'Total geral', 'moeda'],
		['totais.geral_rs', 'Total geral com R$', 'moeda_rs', '', { fonte: 'totais.geral' }],
		['totais.geral_extenso', 'Total geral por extenso', 'extenso', '', { fonte: 'totais.geral' }],
		['totais.parcelas', 'Soma das parcelas', 'moeda'],
		['totais.parcelas_extenso', 'Soma das parcelas por extenso', 'extenso', '', { fonte: 'totais.parcelas' }],
		['totais.quantidade_itens', 'Quantidade de itens (linhas)', 'inteiro'],
		['totais.quantidade_produtos', 'Soma das quantidades dos produtos', 'quantidade'],
		['totais.quantidade_servicos', 'Quantidade de serviços (linhas)', 'inteiro'],
		['totais.quantidade_parcelas', 'Quantidade de parcelas', 'inteiro'],
		['totais.quantidade_parcelas_extenso', 'Quantidade de parcelas por extenso', 'numero_extenso', '', { fonte: 'totais.quantidade_parcelas' }],
		['totais.servicos_bruto_extenso', 'Serviços sem desconto por extenso', 'extenso', '', { fonte: 'totais.servicos_bruto' }],
		['totais.servicos_extenso', 'Serviços com desconto por extenso', 'extenso', '', { fonte: 'totais.servicos' }],
		['totais.percentual_desconto_produtos', 'Desconto dos produtos (%)', 'percentual'],
		['totais.percentual_desconto_servicos', 'Desconto dos serviços (%)', 'percentual'],
		['totais.produtos_tributos', 'Produtos + tributos', 'moeda', 'Total geral menos os serviços.'],
		['totais.base_ipi', 'Base do IPI', 'moeda'],
		['totais.base_icms', 'Base do ICMS', 'moeda'],
		['totais.icms', 'ICMS', 'moeda'],
		['totais.base_icms_st', 'Base do ICMS-ST', 'moeda'],
		['totais.icms_recolhido', 'ICMS recolhido', 'moeda'],
		['totais.irrf', 'IRRF', 'moeda'],
		['totais.inss', 'INSS', 'moeda'],
		['totais.preco_tabela_unitarios', 'Soma dos preços unitários de tabela', 'moeda'],
		['totais.preco_tabela', 'Total pelo preço de tabela', 'moeda'],
		['totais.custo_medio_produtos', 'Custo médio dos produtos', 'moeda'],
		['totais.ultimo_custo_produtos', 'Último custo dos produtos', 'moeda'],
		['totais.custo_medio_subprodutos', 'Custo médio dos subprodutos', 'moeda'],
		['totais.ultimo_custo_subprodutos', 'Último custo dos subprodutos', 'moeda'],
		['totais.quantidade_menor_unidade', 'Quantidade total na unidade de menor fator', 'quantidade'],
		['totais.peso_produtos', 'Peso dos produtos', 'quantidade', 'Soma do peso dos itens (o informado ou peso do produto × quantidade).'],
		['totais.peso_separado', 'Peso da quantidade separada', 'quantidade'],
		['totais.peso_movimentado', 'Peso da quantidade movimentada', 'quantidade'],
		['totais.peso_faturado', 'Peso da quantidade faturada', 'quantidade'],
		['totais.parcelas_servico', 'Soma das parcelas de serviço', 'moeda'],
		['totais.quantidade_parcelas_servico', 'Quantidade de parcelas de serviço', 'inteiro'],
	] },
	{ grupo: 'Previsão de viagem', tipos: ['orcamento_venda', 'pedido_venda'], ajuda: 'Previsão de viagem do orçamento/pedido (frete por tipo de veículo). Ao imprimir, escolhe-se o frete junto com o produto (CIF) ou separado (FOB): os valores dos itens e o frete dos totais seguem a escolha. Sem previsão, sai vazio.', itens: [
		['previsao.km', 'Distância (km)', 'quantidade'],
		['previsao.modalidade', 'Modalidade do frete', 'texto', 'CIF, FOB ou Outro (CT-e), como gravado na previsão.'],
		['previsao.com_cte', 'Com CT-e', 'texto', 'Sim ou Não.'],
		['previsao.total_viagens', 'Quantidade de viagens', 'quantidade'],
		['previsao.valor_total', 'Valor total do frete', 'moeda'],
		['previsao.impressao', 'Frete na impressão', 'texto', '"Frete junto com o produto" (CIF) ou "Frete separado do produto" (FOB), conforme a escolha ao imprimir.'],
		['previsao.frete_no_produto', 'Frete embutido nos produtos', 'moeda', 'Parte do frete que está no valor unitário dos itens (impressão CIF).'],
		['previsao.frete_separado', 'Frete separado', 'moeda', 'Frete fora do valor dos produtos (impressão FOB).'],
		['previsao.observacoes', 'Observações do frete', 'texto'],
	] },
	{ grupo: 'Viagens previstas', tipos: ['orcamento_venda', 'pedido_venda'], lista: 'viagens', ajuda: 'Use dentro de uma linha marcada com "Repetir para cada viagem prevista" (uma linha por tipo de veículo).', itens: [
		['viagem.tipo', 'Tipo de veículo', 'texto'],
		['viagem.quantidade', 'Quantidade de viagens', 'quantidade'],
		['viagem.valor_viagem', 'Valor da viagem', 'moeda'],
		['viagem.valor_total', 'Total do tipo', 'moeda'],
	] },
	{ grupo: 'Ordem de serviço', tipos: ['ordem_servico'], itens: [
		['os.tipo_codigo', 'Código do tipo de OS', 'texto'],
		['os.tipo', 'Tipo de OS', 'texto'],
		['os.local', 'Externa / interna', 'texto'],
		['os.data_aprovacao', 'Data de aprovação', 'data'],
		['os.hora_aprovacao', 'Hora de aprovação', 'hora'],
		['os.data_inicio', 'Início do serviço (data)', 'data'],
		['os.hora_inicio', 'Início do serviço (hora)', 'hora'],
		['os.data_termino', 'Término do serviço (data)', 'data'],
		['os.hora_termino', 'Término do serviço (hora)', 'hora'],
		['os.tecnico_orcamento', 'Técnico do orçamento', 'texto'],
		['os.tecnico_execucao_codigo', 'Técnico da execução: código', 'texto'],
		['os.tecnico_execucao', 'Técnico da execução: nome', 'texto'],
		['os.tecnico_execucao_apelido', 'Técnico da execução: apelido', 'texto'],
		['os.defeito', 'Defeito / observação (1)', 'texto', 'Campo de observações da OS (no desktop, "Defeito/Observação (1)").'],
		['os.solucao', 'Solução / observação (2)', 'texto', 'Segundo campo de observações da OS (no desktop, "Solução/Observação (2)").'],
		['os.data_garantia', 'Garantia até', 'data'],
		['os.dias_garantia', 'Dias de garantia', 'inteiro'],
		['os.nf_entrada', 'Nota fiscal de entrada do produto', 'texto'],
		['os.pedido_compra', 'Pedido de compra do cliente', 'texto'],
		['os.lote', 'Lote do produto', 'texto', 'Lote do produto locado atendido na OS.'],
	] },
	{ grupo: 'Produto do cliente', tipos: ['ordem_servico'], ajuda: 'Equipamento do cliente atendido na OS (Clientes > Produtos do cliente).', itens: [
		['equipamento.codigo', 'Código', 'texto'],
		['equipamento.descricao', 'Descrição', 'texto'],
		['equipamento.marca', 'Marca', 'texto'],
		['equipamento.modelo', 'Modelo', 'texto'],
		['equipamento.serie', 'Série', 'texto'],
		['equipamento.patrimonio', 'Patrimônio', 'texto'],
		['equipamento.voltagem', 'Voltagem', 'texto'],
		['equipamento.cor', 'Cor', 'texto'],
		['equipamento.acessorio', 'Acessórios', 'texto'],
		['equipamento.observacao_cliente', 'Observação do cliente', 'texto'],
		['equipamento.observacao_oficina', 'Observação da oficina', 'texto'],
		['equipamento.defeito', 'Defeito informado', 'texto'],
	] },
	{ grupo: 'Check-lists', tipos: ['ordem_servico'], lista: 'checklists', ajuda: 'Use dentro de uma linha marcada com "Repetir para cada check-list".', itens: [
		['checklist.codigo', 'Código do check-list', 'texto'],
		['checklist.descricao', 'Check-list', 'texto'],
		['checklist.itens', 'Itens marcados', 'texto', 'Itens do check-list marcados na OS, separados por vírgula.'],
	] },
	{ grupo: 'Itens do check-list', tipos: ['ordem_servico'], lista: 'checklist_itens', ajuda: 'Um item marcado por linha, dentro do check-list: use numa linha marcada com "Repetir para cada item do check-list", dentro do grupo de linhas que repete o check-list.', itens: [
		['checklist_item.codigo', 'Código do item', 'texto'],
		['checklist_item.descricao', 'Item', 'texto'],
	] },
	{ grupo: 'Contrato', tipos: ['contrato_venda'], itens: [
		['contrato.inicio_vigencia', 'Início da vigência', 'data'],
		['contrato.inicio_vigencia_extenso', 'Início da vigência por extenso', 'data_extenso', '', { fonte: 'contrato.inicio_vigencia' }],
		['contrato.fim_vigencia', 'Fim da vigência', 'data'],
		['contrato.fim_vigencia_extenso', 'Fim da vigência por extenso', 'data_extenso', '', { fonte: 'contrato.fim_vigencia' }],
		['contrato.meses_vigencia', 'Meses de vigência', 'inteiro'],
		['contrato.meses_vigencia_extenso', 'Meses de vigência por extenso', 'numero_extenso', '', { fonte: 'contrato.meses_vigencia' }],
		['contrato.dias_vigencia', 'Dias de vigência', 'inteiro'],
		['contrato.dias_vigencia_extenso', 'Dias de vigência por extenso', 'numero_extenso', '', { fonte: 'contrato.dias_vigencia' }],
		['contrato.periodicidade', 'Periodicidade das parcelas', 'texto'],
		['contrato.dia_vencimento', 'Dia do vencimento', 'inteiro'],
		['contrato.valor_parcela', 'Valor da parcela', 'moeda', 'Valor da primeira parcela do contrato.'],
		['contrato.valor_parcela_extenso', 'Valor da parcela por extenso', 'extenso', '', { fonte: 'contrato.valor_parcela' }],
		['contrato.desconto_vencimento', 'Desconto até o vencimento', 'moeda'],
		['contrato.data_fechamento', 'Data de fechamento', 'data'],
		['contrato.cliente_financeiro', 'Cliente financeiro', 'texto'],
		['contrato.responsavel_financeiro', 'Responsável financeiro', 'texto'],
		['contrato.representante_nome', 'Representante legal: nome', 'texto'],
		['contrato.representante_cpf', 'Representante legal: CPF', 'documento'],
		['contrato.representante_rg', 'Representante legal: RG', 'texto'],
		['contrato.testemunha1_nome', 'Testemunha 1: nome', 'texto'],
		['contrato.testemunha1_cpf', 'Testemunha 1: CPF', 'documento'],
		['contrato.testemunha1_rg', 'Testemunha 1: RG', 'texto'],
		['contrato.testemunha2_nome', 'Testemunha 2: nome', 'texto'],
		['contrato.testemunha2_cpf', 'Testemunha 2: CPF', 'documento'],
		['contrato.testemunha2_rg', 'Testemunha 2: RG', 'texto'],
	] },
	...SERIES_FIXAS(),
	{ grupo: 'Assinaturas', itens: [
		['assinaturas.local_data', 'Local e data', 'texto', 'Cidade da empresa e a data de hoje por extenso ("Maringá, 15 de novembro de 2026").'],
		['assinaturas.cliente_nome', 'Nome do cliente', 'texto', '', { fonte: 'cliente.nome' }],
		['assinaturas.cliente_documento', 'CPF/CNPJ do cliente', 'documento', '', { fonte: 'cliente.documento' }],
		['assinaturas.empresa_nome', 'Razão social da empresa', 'texto', '', { fonte: 'empresa.razao_social' }],
		['assinaturas.empresa_cnpj', 'CNPJ da empresa', 'documento', '', { fonte: 'empresa.cnpj' }],
		['assinaturas.vendedor_nome', 'Nome do vendedor', 'texto', '', { fonte: 'vendedor.nome' }],
	] },
	{ grupo: 'Ordem de produção', tipos: ['ordem_producao'], itens: [
		['ordem.codigo', 'Número da ordem', 'texto'],
		['ordem.barras', 'Código de barras do número da ordem', 'imagem', 'Code 128 com o número da ordem.'],
		['ordem.codigo_producao', 'Código da produção', 'texto'],
		['ordem.lote', 'Lote', 'texto'],
		['ordem.lote_producao', 'Lote de produção', 'texto'],
		['ordem.quantidade', 'Quantidade', 'quantidade'],
		['ordem.produzido', 'Quantidade produzida', 'quantidade', 'Produzido na última operação do roteiro.'],
		['ordem.perdido', 'Quantidade perdida', 'quantidade', 'Soma das perdas de todas as operações.'],
		['ordem.situacao', 'Situação', 'texto'],
		['ordem.urgente', 'Urgente (Sim/Não)', 'texto'],
		['ordem.inicio', 'Data de início', 'data'],
		['ordem.inicio_hora', 'Hora de início', 'hora'],
		['ordem.inicio_completo', 'Início (data e hora)', 'texto'],
		['ordem.previsao', 'Data prevista de término', 'data'],
		['ordem.previsao_hora', 'Hora prevista de término', 'hora'],
		['ordem.previsao_completo', 'Previsão de término (data e hora)', 'texto'],
		['ordem.termino', 'Data de encerramento', 'data', 'Vazia na ordem aberta.'],
		['ordem.termino_hora', 'Hora de encerramento', 'hora'],
		['ordem.termino_completo', 'Encerramento (data e hora)', 'texto'],
		['ordem.tempo_previsto', 'Tempo previsto total', 'texto', 'Soma das operações, em horas e minutos (hh:mm).'],
		['ordem.tempo_gasto', 'Tempo gasto total', 'texto', 'Soma das operações, em horas e minutos (hh:mm).'],
		['ordem.setor', 'Setor de destino', 'texto', 'Setor que recebe o produto acabado.'],
		['ordem.responsavel', 'Responsável', 'texto'],
		['ordem.observacoes', 'Observações', 'texto'],
		['ordem.pedidos', 'Números dos pedidos de origem', 'texto', 'Separados por vírgula.'],
		['ordem.clientes', 'Clientes dos pedidos de origem', 'texto', 'Separados por vírgula.'],
		['ordem.quantidade_componentes', 'Quantidade de componentes', 'inteiro', 'Para mostrar um trecho só quando houver componentes.'],
		['ordem.quantidade_operacoes', 'Quantidade de operações', 'inteiro'],
		['ordem.quantidade_apontamentos', 'Quantidade de apontamentos', 'inteiro'],
		['ordem.quantidade_pedidos', 'Quantidade de pedidos', 'inteiro'],
		['ordem.quantidade_caracteristicas', 'Quantidade de características', 'inteiro'],
		['ordem.quantidade_imagens', 'Quantidade de imagens', 'inteiro'],
	] },
	{ grupo: 'Produto da ordem', tipos: ['ordem_producao'], itens: [
		['produto.codigo', 'Código', 'texto'],
		['produto.descricao', 'Descrição', 'texto'],
		['produto.descricao_reduzida', 'Descrição reduzida', 'texto'],
		['produto.referencia', 'Referência / número original', 'texto'],
		['produto.codigo_barras', 'Código de barras / número do fabricante', 'texto'],
		['produto.unidade', 'Unidade', 'texto'],
		['produto.marca', 'Marca', 'texto'],
		['produto.grupo', 'Grupo', 'texto'],
		['produto.aplicacao', 'Aplicação', 'texto'],
		['produto.mensagem', 'Mensagem do produto', 'texto'],
		['produto.ncm', 'NCM', 'texto'],
		['produto.classificacao_codigo', 'Código da classificação fiscal', 'texto'],
		['produto.local', 'Local no estoque', 'texto', 'Local do produto no setor de destino da ordem ou, sem ele, no primeiro setor com local informado.'],
		['produto.garantia_meses', 'Garantia (meses)', 'inteiro'],
		['produto.custo_medio', 'Custo médio', 'moeda'],
		['produto.ultimo_custo', 'Último custo', 'moeda'],
		['produto.custo_medio_total', 'Custo médio total', 'moeda', 'Custo médio × quantidade da ordem.'],
		['produto.ultimo_custo_total', 'Último custo total', 'moeda', 'Último custo × quantidade da ordem.'],
	] },
	{ grupo: 'Componentes da ordem', tipos: ['ordem_producao'], lista: 'componentes_op', ajuda: 'Use dentro de uma linha marcada com "Repetir para cada componente da ordem".', itens: [
		['material.item', 'Item', 'texto'],
		['material.codigo', 'Código do produto', 'texto'],
		['material.descricao', 'Descrição', 'texto'],
		['material.descricao_reduzida', 'Descrição reduzida', 'texto'],
		['material.referencia', 'Referência / número original', 'texto'],
		['material.codigo_barras', 'Código de barras / número do fabricante', 'texto'],
		['material.unidade', 'Unidade', 'texto'],
		['material.quantidade', 'Quantidade prevista', 'quantidade'],
		['material.utilizado', 'Quantidade utilizada', 'quantidade'],
		['material.perdido', 'Quantidade perdida', 'quantidade'],
		['material.devolvido', 'Quantidade devolvida', 'quantidade'],
		['material.substituido', 'Quantidade substituída', 'quantidade'],
		['material.substituto_codigo', 'Código do substituto', 'texto'],
		['material.substituto_descricao', 'Descrição do substituto', 'texto'],
		['material.setor', 'Setor', 'texto'],
		['material.local', 'Local no estoque', 'texto'],
		['material.lote', 'Lote', 'texto'],
		['material.mensagem', 'Mensagem do produto', 'texto'],
		['material.ncm', 'NCM', 'texto'],
		['material.classificacao_codigo', 'Código da classificação fiscal', 'texto'],
		['material.custo', 'Custo', 'moeda'],
		['material.ultimo_custo', 'Último custo', 'moeda'],
		['material.total', 'Custo total', 'moeda', 'Quantidade prevista × custo.'],
	] },
	{ grupo: 'Operações da ordem', tipos: ['ordem_producao'], lista: 'operacoes_op', ajuda: 'Use dentro de uma linha marcada com "Repetir para cada operação da ordem".', itens: [
		['operacao.sequencia', 'Sequência', 'texto'],
		['operacao.descricao', 'Descrição', 'texto'],
		['operacao.situacao', 'Situação', 'texto'],
		['operacao.recurso', 'Recurso', 'texto'],
		['operacao.celula', 'Célula de trabalho', 'texto'],
		['operacao.tempo_previsto', 'Tempo previsto', 'texto'],
		['operacao.tempo_gasto', 'Tempo gasto', 'texto'],
		['operacao.produzido', 'Quantidade produzida', 'quantidade'],
		['operacao.perdido', 'Quantidade perdida', 'quantidade'],
		['operacao.inicio_previsto', 'Início previsto (data e hora)', 'texto'],
		['operacao.termino_previsto', 'Término previsto (data e hora)', 'texto'],
		['operacao.codigo_barras', 'Número do código de barras', 'texto'],
		['operacao.barras', 'Código de barras', 'imagem', 'Code 128 lido no apontamento da produção.'],
		['operacao.codigo', 'Código da operação', 'texto'],
	] },
	{ grupo: 'Apontamentos da ordem', tipos: ['ordem_producao'], lista: 'apontamentos_op', ajuda: 'Use dentro de uma linha marcada com "Repetir para cada apontamento da ordem".', itens: [
		['apontamento.operacao', 'Operação', 'texto'],
		['apontamento.sequencia', 'Sequência da operação', 'texto'],
		['apontamento.data_inicio', 'Data de início', 'data'],
		['apontamento.hora_inicio', 'Hora de início', 'hora'],
		['apontamento.data_termino', 'Data de término', 'data'],
		['apontamento.hora_termino', 'Hora de término', 'hora'],
		['apontamento.tempo_previsto', 'Tempo previsto da operação', 'texto'],
		['apontamento.tempo_gasto', 'Tempo gasto', 'texto', 'Do início ao término do apontamento (hh:mm).'],
		['apontamento.produzido', 'Quantidade produzida', 'quantidade'],
		['apontamento.perdido', 'Quantidade perdida', 'quantidade'],
		['apontamento.quantidade', 'Produzido + perdido', 'quantidade'],
		['apontamento.codigo', 'Código do apontamento', 'texto'],
	] },
	{ grupo: 'Pedidos de origem', tipos: ['ordem_producao'], lista: 'pedidos_op', ajuda: 'Use dentro de uma linha marcada com "Repetir para cada pedido de origem".', itens: [
		['pedido.numero', 'Número do pedido', 'texto'],
		['pedido.codigo', 'Código do pedido', 'texto'],
		['pedido.cliente', 'Cliente', 'texto'],
		['pedido.cliente_razao', 'Razão social do cliente', 'texto'],
		['pedido.vendedor', 'Vendedor', 'texto'],
		['pedido.data', 'Data do pedido', 'data'],
		['pedido.previsao_entrega', 'Previsão de entrega', 'data'],
		['pedido.quantidade', 'Quantidade do pedido na ordem', 'quantidade'],
		['pedido.total', 'Total geral do pedido', 'moeda'],
	] },
	{ grupo: 'Características da ordem', tipos: ['ordem_producao'], lista: 'caracteristicas_op', ajuda: 'Use dentro de uma linha marcada com "Repetir para cada característica da ordem".', itens: [
		['caracteristica.descricao', 'Descrição', 'texto'],
		['caracteristica.valor', 'Valor', 'texto'],
		['caracteristica.unidade', 'Unidade', 'texto'],
		['caracteristica.valor_unidade', 'Valor com a unidade', 'texto'],
		['caracteristica.item', 'Item', 'texto'],
		['caracteristica.codigo', 'Código', 'texto'],
	] },
	{ grupo: 'Imagens da ordem', tipos: ['ordem_producao'], lista: 'imagens_op', ajuda: 'Use dentro de uma linha marcada com "Repetir para cada imagem da ordem".', itens: [
		['imagem.arquivo', 'Imagem', 'imagem', 'Os PDF anexados à ordem não saem no documento.'],
		['imagem.descricao', 'Descrição', 'texto'],
		['imagem.sequencia', 'Sequência', 'texto'],
	] },
	{ grupo: 'Recursos da ordem', tipos: ['ordem_producao'], lista: 'recursos_op', ajuda: 'Use dentro de uma linha marcada com "Repetir para cada recurso da ordem".', itens: [
		['recurso.item', 'Sequência da operação', 'texto'],
		['recurso.codigo', 'Código', 'texto'],
		['recurso.nome', 'Nome', 'texto'],
		['recurso.tipo', 'Tipo (Máquina ou Operador)', 'texto'],
		['recurso.tempo_previsto', 'Tempo previsto', 'texto'],
	] },
	{ grupo: 'Máquinas da ordem', tipos: ['ordem_producao'], lista: 'maquinas_op', ajuda: 'Use dentro de uma linha marcada com "Repetir para cada máquina da ordem".', itens: [
		['maquina.codigo', 'Código', 'texto'],
		['maquina.nome', 'Descrição', 'texto'],
	] },
	{ grupo: 'Operadores da ordem', tipos: ['ordem_producao'], lista: 'operadores_op', ajuda: 'Use dentro de uma linha marcada com "Repetir para cada operador da ordem".', itens: [
		['operador.codigo', 'Código', 'texto'],
		['operador.nome', 'Nome', 'texto'],
	] },
	{ grupo: 'Termo do livro fiscal', tipos: ['termo_livro_fiscal'], ajuda: 'Valores escolhidos na tela do termo (Contábil e Escrita > Livro fiscal > Termos abertura/encerramento).', itens: [
		['termo.tipo', 'Abertura ou Encerramento', 'texto'],
		['termo.tipo_minusculo', 'abertura ou encerramento (minúsculas)', 'texto'],
		['termo.tipo_maiusculo', 'ABERTURA ou ENCERRAMENTO (maiúsculas)', 'texto'],
		['termo.abertura', 'É termo de abertura (S/N)', 'texto', 'Use nas condições: "mostrar só se" igual a S (abertura) ou N (encerramento).'],
		['termo.livro', 'Entradas ou Saídas', 'texto'],
		['termo.livro_minusculo', 'entradas ou saídas (minúsculas)', 'texto'],
		['termo.livro_maiusculo', 'ENTRADAS ou SAÍDAS (maiúsculas)', 'texto'],
		['termo.registro', 'Nome do livro ("Registro de Entradas")', 'texto'],
		['termo.numero', 'Número do livro', 'inteiro'],
		['termo.modelo', 'Modelo do livro', 'texto'],
		['termo.folhas', 'Quantidade de folhas', 'inteiro'],
		['termo.folhas_extenso', 'Quantidade de folhas por extenso', 'texto', 'No feminino, como pede "folhas" ("quinhentas", "duas mil e uma").'],
		['termo.data', 'Data do termo', 'data'],
		['termo.data_extenso', 'Data do termo por extenso', 'data_extenso', '', { fonte: 'termo.data' }],
		['termo.local_data', 'Local e data', 'texto', 'Cidade da empresa e a data do termo por extenso ("Maringá, 12 de dezembro de 2026").'],
	] },
	{ grupo: 'Recebimento', tipos: ['recibo_recebimento'], ajuda: 'Totais da baixa: os títulos do mesmo cliente recebidos juntos.', itens: [
		['recebimento.valor_pago', 'Valor recebido', 'moeda'],
		['recebimento.valor_pago_extenso', 'Valor recebido por extenso', 'extenso', '', { fonte: 'recebimento.valor_pago' }],
		['recebimento.data', 'Data do recebimento', 'data'],
		['recebimento.data_extenso', 'Data do recebimento por extenso', 'data_extenso', '', { fonte: 'recebimento.data' }],
		['recebimento.local_data', 'Local e data do recebimento', 'texto', 'Cidade da empresa e a data do recebimento por extenso.'],
		['recebimento.documentos', 'Documentos recebidos', 'texto', 'Documento e parcela de cada título, separados por vírgula.'],
		['recebimento.quantidade', 'Quantidade de títulos', 'inteiro'],
		['recebimento.valor', 'Valor dos títulos', 'moeda', 'Soma dos títulos, antes dos juros e descontos.'],
		['recebimento.acrescimos', 'Juros, multa e acréscimos', 'moeda'],
		['recebimento.desconto', 'Descontos', 'moeda'],
		['recebimento.formas', 'Formas de pagamento', 'texto', 'Todas numa linha, com o troco quando houver ("Dinheiro R$ 100,00, Pix R$ 50,00").'],
		['recebimento.troco', 'Troco', 'moeda'],
		['recebimento.credito_gerado', 'Crédito gerado para o cliente', 'moeda'],
		['recebimento.em_aberto_quantidade', 'Quantidade de parcelas em aberto', 'inteiro'],
		['recebimento.em_aberto_valor', 'Valor das parcelas em aberto', 'moeda'],
		['recebimento.historico', 'Histórico do título', 'texto', 'Histórico do primeiro título da baixa.'],
		['recebimento.caixa', 'Caixa', 'texto', 'Só quando o recebimento foi no caixa.'],
		['recebimento.codigo', 'Código do título', 'texto'],
		['recebimento.baixa', 'Código da baixa', 'texto'],
	] },
	{ grupo: 'Títulos recebidos', tipos: ['recibo_recebimento'], lista: 'titulos', ajuda: 'Use dentro de uma linha marcada com "Repetir para cada título recebido".', itens: [
		['titulo.documento', 'Documento', 'texto'],
		['titulo.parcela', 'Parcela', 'inteiro'],
		['titulo.emissao', 'Lançamento', 'data'],
		['titulo.vencimento', 'Vencimento', 'data'],
		['titulo.valor', 'Valor', 'moeda'],
		['titulo.juros', 'Juros', 'moeda'],
		['titulo.multa', 'Multa', 'moeda'],
		['titulo.acrescimos', 'Juros, multa e acréscimos', 'moeda'],
		['titulo.desconto', 'Desconto', 'moeda'],
		['titulo.valor_pago', 'Valor pago', 'moeda'],
		['titulo.historico', 'Histórico', 'texto'],
		['titulo.codigo', 'Código', 'texto'],
	] },
	{ grupo: 'Formas de pagamento', tipos: ['recibo_recebimento'], lista: 'formas', ajuda: 'Use dentro de uma linha marcada com "Repetir para cada forma de pagamento".', itens: [
		['forma.nome', 'Forma de pagamento', 'texto'],
		['forma.valor', 'Valor', 'moeda'],
		['forma.detalhe', 'Detalhe', 'texto', 'Nome do cartão, número do cheque ou conta.'],
	] },
	{ grupo: 'Parcelas em aberto', tipos: ['recibo_recebimento'], lista: 'em_aberto', ajuda: 'Use dentro de uma linha marcada com "Repetir para cada parcela em aberto" (até 30, pelo vencimento).', itens: [
		['aberta.documento', 'Documento', 'texto'],
		['aberta.parcela', 'Parcela', 'inteiro'],
		['aberta.vencimento', 'Vencimento', 'data'],
		['aberta.valor', 'Valor', 'moeda'],
		['aberta.codigo', 'Código', 'texto'],
	] },
	{ grupo: 'Página', pagina: true, ajuda: 'Use no cabeçalho ou no rodapé: o número muda em cada página do PDF.', itens: [
		['pagina.numero', 'Número da página', 'pagina'],
		['pagina.total', 'Total de páginas', 'pagina'],
	] },
];

/** O grupo vale para o tipo: restrito por g.tipos e, nos tipos com lista própria (t.grupos), só os listados. */
function grupoDoTipo(g, tipo) {
	const t = TIPOS[tipo];
	if (!t) return false;
	if (g.tipos && !g.tipos.includes(tipo)) return false;
	return !t.grupos || t.grupos.includes(g.grupo);
}

/** Variáveis do tipo: { chave: { chave, grupo, rotulo, tipo, descricao, fonte, lista } }. */
function variaveis(tipo) {
	const t = TIPOS[tipo];
	const saida = {};
	if (!t) return saida;
	for (const g of GRUPOS) {
		if (!grupoDoTipo(g, tipo)) continue;
		for (const [chave, rotulo, formato, descricao, extras] of g.itens) {
			saida[chave] = { chave, grupo: (g.nomes && g.nomes[tipo]) || g.grupo, rotulo, tipo: formato, descricao: descricao || '', fonte: (extras && extras.fonte) || chave, lista: g.lista || null };
		}
	}
	return saida;
}

/** Grupos para o painel do editor (com o exemplo de cada variável, quando informado). */
function grupos(tipo, exemplos = {}) {
	const t = TIPOS[tipo];
	if (!t) return [];
	return GRUPOS.filter((g) => grupoDoTipo(g, tipo)).map((g) => ({
		grupo: (g.nomes && g.nomes[tipo]) || g.grupo, lista: g.lista || null, ajuda: g.ajuda || '',
		itens: g.itens.map(([chave, rotulo, formato, descricao]) => ({ chave, rotulo, tipo: formato, descricao: descricao || '', exemplo: exemplos[chave] ?? '' })),
	}));
}

// ----------------------------------------------------------------------------------------------- blocos

const CABECALHO_EMPRESA = `<table class="doc-sem-borda" style="width:100%"><tbody><tr>
<td style="width:28%;vertical-align:middle"><img src="{{empresa.logo}}" alt="Logomarca" style="height:60px"></td>
<td style="width:72%;text-align:right;vertical-align:middle"><strong style="font-size:13pt">{{empresa.razao_social}}</strong><br>
CNPJ {{empresa.cnpj}} · IE {{empresa.inscricao_estadual}}<br>
{{empresa.endereco}} · {{empresa.bairro}} · {{empresa.cidade_uf}} · CEP {{empresa.cep}}<br>
{{empresa.telefone}} · {{empresa.email}}</td>
</tr></tbody></table><hr>`;

const DADOS_CLIENTE = `<table class="doc-tabela" style="width:100%"><tbody>
<tr><td colspan="2"><strong>Cliente:</strong> {{cliente.codigo}} - {{cliente.nome}}</td><td><strong>CPF/CNPJ:</strong> {{cliente.documento}}</td></tr>
<tr><td colspan="2"><strong>Endereço:</strong> {{cliente.endereco}} - {{cliente.bairro}}</td><td><strong>RG/IE:</strong> {{cliente.rg_ie}}</td></tr>
<tr><td><strong>Cidade:</strong> {{cliente.cidade_uf}}</td><td><strong>CEP:</strong> {{cliente.cep}}</td><td><strong>Telefone:</strong> {{cliente.telefone}} {{cliente.celular}}</td></tr>
<tr><td colspan="3"><strong>E-mail:</strong> {{cliente.email}}</td></tr>
</tbody></table><p></p>`;

const TABELA_ITENS = `<table class="doc-tabela" data-se="totais.quantidade_itens" data-se-op="maior" data-se-valor="0" style="width:100%"><thead><tr>
<th style="width:6%;text-align:center">Item</th><th style="width:12%">Código</th><th>Descrição</th><th style="width:7%;text-align:center">Un.</th>
<th style="width:10%;text-align:right">Qtde.</th><th style="width:13%;text-align:right">Unitário</th><th style="width:14%;text-align:right">Total</th>
</tr></thead><tbody>
<tr data-repetir="itens"><td style="text-align:center">{{item.sequencia}}</td><td>{{item.codigo}}</td><td>{{item.descricao}} {{item.complemento}}</td>
<td style="text-align:center">{{item.unidade}}</td><td style="text-align:right">{{item.quantidade}}</td><td style="text-align:right">{{item.unitario_liquido}}</td><td style="text-align:right">{{item.total}}</td></tr>
</tbody></table><p></p>`;

const TABELA_SERVICOS = `<table class="doc-tabela" data-se="totais.quantidade_servicos" data-se-op="maior" data-se-valor="0" style="width:100%"><thead><tr>
<th style="width:6%;text-align:center">Item</th><th style="width:12%">Código</th><th>Serviço</th>
<th style="width:10%;text-align:right">Qtde.</th><th style="width:13%;text-align:right">Unitário</th><th style="width:14%;text-align:right">Total</th>
</tr></thead><tbody>
<tr data-repetir="servicos"><td style="text-align:center">{{servico.sequencia}}</td><td>{{servico.codigo}}</td><td>{{servico.descricao}} {{servico.complemento}}</td>
<td style="text-align:right">{{servico.quantidade}}</td><td style="text-align:right">{{servico.unitario}}</td><td style="text-align:right">{{servico.total}}</td></tr>
</tbody></table><p></p>`;

const TABELA_PARCELAS = `<table class="doc-tabela" data-se="totais.quantidade_parcelas" data-se-op="maior" data-se-valor="0" style="width:70%"><thead><tr>
<th style="width:15%;text-align:center">Parcela</th><th style="width:25%;text-align:center">Vencimento</th><th style="width:25%;text-align:right">Valor</th><th>Forma</th>
</tr></thead><tbody>
<tr data-repetir="parcelas"><td style="text-align:center">{{parcela.numero}}</td><td style="text-align:center">{{parcela.vencimento}}</td><td style="text-align:right">{{parcela.valor}}</td><td>{{parcela.tipo_recebimento}}</td></tr>
</tbody></table><p></p>`;

// Previsão de viagem (chamado 51693): km, viagens por tipo de veículo e como o frete sai nesta impressão
const PREVISAO_VIAGEM = `<div data-se="previsao.total_viagens" data-se-op="maior" data-se-valor="0"><p><strong>Previsão de viagem:</strong> {{previsao.km}} km · {{previsao.total_viagens}} viagem(ns) · {{previsao.modalidade}} · {{previsao.impressao}}</p>
<table class="doc-tabela" style="width:70%"><thead><tr><th>Tipo de veículo</th><th style="width:18%;text-align:right">Viagens</th><th style="width:22%;text-align:right">Valor da viagem</th><th style="width:22%;text-align:right">Total</th></tr></thead><tbody>
<tr data-repetir="viagens"><td>{{viagem.tipo}}</td><td style="text-align:right">{{viagem.quantidade}}</td><td style="text-align:right">{{viagem.valor_viagem}}</td><td style="text-align:right">{{viagem.valor_total}}</td></tr>
</tbody></table><p></p></div>`;

const TOTAIS = `<table class="doc-sem-borda" style="width:100%"><tbody><tr>
<td style="width:55%;vertical-align:top"><strong>Forma de pagamento:</strong> {{documento.forma_pagamento}}</td>
<td style="width:45%;vertical-align:top"><table class="doc-tabela" style="width:100%"><tbody>
<tr><td>Produtos</td><td style="text-align:right">{{totais.produtos_bruto}}</td></tr>
<tr><td>Serviços</td><td style="text-align:right">{{totais.servicos_bruto}}</td></tr>
<tr data-se="totais.descontos" data-se-op="maior" data-se-valor="0"><td>Descontos</td><td style="text-align:right">- {{totais.descontos}}</td></tr>
<tr data-se="totais.frete" data-se-op="maior" data-se-valor="0"><td>Frete</td><td style="text-align:right">{{totais.frete}}</td></tr>
<tr><td><strong>Total geral</strong></td><td style="text-align:right"><strong>{{totais.geral_rs}}</strong></td></tr>
</tbody></table></td></tr></tbody></table>
<p style="text-align:right"><em>({{totais.geral_extenso}})</em></p>`;

const ASSINATURAS = `<p>{{assinaturas.local_data}}.</p><p></p>
<table class="doc-sem-borda" style="width:100%"><tbody><tr>
<td style="width:50%;text-align:center;padding-top:30px">______________________________________<br>{{assinaturas.empresa_nome}}<br>CNPJ {{assinaturas.empresa_cnpj}}</td>
<td style="width:50%;text-align:center;padding-top:30px">______________________________________<br>{{assinaturas.cliente_nome}}<br>CPF/CNPJ {{assinaturas.cliente_documento}}</td>
</tr></tbody></table>`;

const TESTEMUNHAS = `<p><strong>Testemunhas:</strong></p>
<table class="doc-sem-borda" style="width:100%"><tbody><tr>
<td style="width:50%;text-align:center;padding-top:30px">______________________________________<br>{{contrato.testemunha1_nome}}<br>CPF {{contrato.testemunha1_cpf}}</td>
<td style="width:50%;text-align:center;padding-top:30px">______________________________________<br>{{contrato.testemunha2_nome}}<br>CPF {{contrato.testemunha2_cpf}}</td>
</tr></tbody></table>`;

const VIGENCIA = `<p><strong>Vigência:</strong> de {{contrato.inicio_vigencia}} a {{contrato.fim_vigencia}} ({{contrato.meses_vigencia}} meses), em {{totais.quantidade_parcelas}} parcelas de R$ {{contrato.valor_parcela}} ({{contrato.valor_parcela_extenso}}), periodicidade {{contrato.periodicidade}}, com vencimento no dia {{contrato.dia_vencimento}}.</p>`;

const RODAPE_PAGINA = '<p style="text-align:right;font-size:8pt">{{empresa.razao_social}} · Página {{pagina.numero}} de {{pagina.total}}</p>';

const DADOS_OS = `<table class="doc-tabela" style="width:100%"><tbody>
<tr><td><strong>Tipo de OS:</strong> {{os.tipo}}</td><td><strong>Atendimento:</strong> {{os.local}}</td><td><strong>Técnico:</strong> {{os.tecnico_execucao}}</td></tr>
<tr><td><strong>Abertura:</strong> {{documento.data_cadastro}} {{documento.hora_cadastro}}</td><td><strong>Início:</strong> {{os.data_inicio}} {{os.hora_inicio}}</td><td><strong>Término:</strong> {{os.data_termino}} {{os.hora_termino}}</td></tr>
<tr data-se="os.defeito" data-se-op="preenchido"><td colspan="3"><strong>Defeito / observação:</strong> {{os.defeito}}</td></tr>
<tr data-se="os.solucao" data-se-op="preenchido"><td colspan="3"><strong>Solução:</strong> {{os.solucao}}</td></tr>
<tr data-se="os.data_garantia" data-se-op="preenchido"><td colspan="3"><strong>Garantia até:</strong> {{os.data_garantia}}</td></tr>
</tbody></table><p></p>`;

const EQUIPAMENTO = `<table class="doc-tabela" data-se="equipamento.descricao" data-se-op="preenchido" style="width:100%"><tbody>
<tr><th colspan="3">Produto do cliente</th></tr>
<tr><td colspan="2"><strong>Equipamento:</strong> {{equipamento.codigo}} - {{equipamento.descricao}}</td><td><strong>Série:</strong> {{equipamento.serie}}</td></tr>
<tr><td><strong>Marca/modelo:</strong> {{equipamento.marca}} {{equipamento.modelo}}</td><td><strong>Patrimônio:</strong> {{equipamento.patrimonio}}</td><td><strong>Voltagem:</strong> {{equipamento.voltagem}}</td></tr>
<tr><td colspan="3"><strong>Acessórios:</strong> {{equipamento.acessorio}}</td></tr>
<tr data-se="equipamento.defeito" data-se-op="preenchido"><td colspan="3"><strong>Defeito informado:</strong> {{equipamento.defeito}}</td></tr>
</tbody></table><p></p>`;

const CHECKLISTS = `<table class="doc-tabela" style="width:100%"><thead><tr><th style="width:35%">Check-list</th><th>Itens conferidos</th></tr></thead><tbody>
<tr data-repetir="checklists"><td>{{checklist.descricao}}</td><td>{{checklist.itens}}</td></tr>
</tbody></table><p></p>`;

const TERMO_DEVOLUCAO = `<h3 style="text-align:center">TERMO DE DEVOLUÇÃO Nº {{documento.numero}}</h3>
<p style="text-align:justify">Recebemos de {{cliente.nome}}, CPF/CNPJ {{cliente.documento}}, em {{documento.data_cadastro}}, os itens abaixo em devolução<span data-se="documento.origem" data-se-op="preenchido"> referentes ao pedido {{documento.origem}}</span>, no valor total de R$ {{totais.geral}} ({{totais.geral_extenso}}).</p>`;

// Ordem de produção: o documento completo (ponto de partida do modelo) e as partes dele
const ORDEM_PRODUCAO = require('./provedores/producao_texto');

// Texto padrão do termo do livro fiscal (o mesmo usado quando a empresa não tem modelo)
const TERMO_LIVRO_FISCAL = require('./provedores/livro_fiscal_texto');

// Recibo de recebimento: ponto de partida do modelo
const RECIBO_RECEBIMENTO = require('./provedores/recibo_recebimento_texto');

const BLOCOS = [
	{ chave: 'cabecalho_empresa', nome: 'Cabeçalho da empresa com logomarca', icone: 'fa-building', html: CABECALHO_EMPRESA },
	{ chave: 'dados_cliente', nome: 'Dados do cliente', icone: 'fa-user', html: DADOS_CLIENTE },
	{ chave: 'dados_os', nome: 'Dados da ordem de serviço', icone: 'fa-tools', html: DADOS_OS, tipos: ['ordem_servico'] },
	{ chave: 'equipamento', nome: 'Produto do cliente (equipamento)', icone: 'fa-laptop-medical', html: EQUIPAMENTO, tipos: ['ordem_servico'] },
	{ chave: 'termo_devolucao', nome: 'Termo de devolução', icone: 'fa-undo', html: TERMO_DEVOLUCAO, tipos: ['devolucao_venda'] },
	{ chave: 'tabela_itens', nome: 'Tabela de itens', nomes: { ordem_servico: 'Tabela de peças', devolucao_venda: 'Tabela de itens devolvidos' }, icone: 'fa-boxes', html: TABELA_ITENS },
	{ chave: 'tabela_servicos', nome: 'Tabela de serviços', icone: 'fa-tools', html: TABELA_SERVICOS },
	{ chave: 'tabela_parcelas', nome: 'Tabela de parcelas', icone: 'fa-calendar-alt', html: TABELA_PARCELAS },
	{ chave: 'checklists', nome: 'Check-lists da OS', icone: 'fa-tasks', html: CHECKLISTS, tipos: ['ordem_servico'] },
	{ chave: 'previsao_viagem', nome: 'Previsão de viagem (km e viagens)', icone: 'fa-truck', html: PREVISAO_VIAGEM, tipos: ['orcamento_venda', 'pedido_venda'] },
	{ chave: 'totais', nome: 'Totais e forma de pagamento', icone: 'fa-calculator', html: TOTAIS },
	{ chave: 'vigencia', nome: 'Vigência do contrato', icone: 'fa-file-signature', html: VIGENCIA, tipos: ['contrato_venda'] },
	{ chave: 'assinaturas', nome: 'Assinaturas (empresa e cliente)', icone: 'fa-signature', html: ASSINATURAS },
	{ chave: 'testemunhas', nome: 'Testemunhas', icone: 'fa-user-friends', html: TESTEMUNHAS, tipos: ['contrato_venda'] },
	{ chave: 'op_completa', nome: 'Ordem de produção completa', icone: 'fa-industry', html: ORDEM_PRODUCAO.completa, tipos: ['ordem_producao'] },
	{ chave: 'op_dados', nome: 'Dados da ordem e do produto', icone: 'fa-clipboard-list', html: ORDEM_PRODUCAO.dados, tipos: ['ordem_producao'] },
	{ chave: 'op_caracteristicas', nome: 'Características da ordem', icone: 'fa-ruler-combined', html: ORDEM_PRODUCAO.caracteristicas, tipos: ['ordem_producao'] },
	{ chave: 'op_componentes', nome: 'Tabela de componentes', icone: 'fa-cubes', html: ORDEM_PRODUCAO.componentes, tipos: ['ordem_producao'] },
	{ chave: 'op_operacoes', nome: 'Tabela de operações com código de barras', icone: 'fa-barcode', html: ORDEM_PRODUCAO.operacoes, tipos: ['ordem_producao'] },
	{ chave: 'op_apontamentos', nome: 'Tabela de apontamentos', icone: 'fa-stopwatch', html: ORDEM_PRODUCAO.apontamentos, tipos: ['ordem_producao'] },
	{ chave: 'op_pedidos', nome: 'Tabela de pedidos de origem', icone: 'fa-file-invoice', html: ORDEM_PRODUCAO.pedidos, tipos: ['ordem_producao'] },
	{ chave: 'op_imagens', nome: 'Imagens da ordem', icone: 'fa-images', html: ORDEM_PRODUCAO.imagens, tipos: ['ordem_producao'] },
	{ chave: 'op_assinaturas', nome: 'Assinaturas (produção e conferência)', icone: 'fa-signature', html: ORDEM_PRODUCAO.assinaturas, tipos: ['ordem_producao'] },
	{ chave: 'termo_livro_fiscal', nome: 'Termo de abertura/encerramento (texto padrão)', icone: 'fa-book', html: TERMO_LIVRO_FISCAL, tipos: ['termo_livro_fiscal'] },
	{ chave: 'recibo_recebimento', nome: 'Recibo com os títulos e as formas de pagamento', icone: 'fa-receipt', html: RECIBO_RECEBIMENTO, tipos: ['recibo_recebimento'] },
	{ chave: 'rodape_pagina', nome: 'Rodapé com "Página X de Y"', icone: 'fa-shoe-prints', html: RODAPE_PAGINA, area: 'rodape' },
];

function blocos(tipo) {
	const t = TIPOS[tipo];
	if (!t) return [];
	return BLOCOS.filter((b) => (!b.tipos || b.tipos.includes(tipo)) && (!t.blocos || t.blocos.includes(b.chave))).map(({ tipos: _t, nomes, ...b }) => ({ ...b, nome: (nomes && nomes[tipo]) || b.nome }));
}

module.exports = { TIPOS, LISTAS, GRUPOS, variaveis, grupos, blocos, listas, linhasDaLista };
